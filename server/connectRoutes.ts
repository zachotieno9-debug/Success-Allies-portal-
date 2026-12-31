import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { GoogleGenAI } from '@google/genai';
import {
  AccessToken,
  EgressClient,
  EncodedFileOutput,
  EncodedFileType,
  GCPUpload,
  RoomServiceClient,
  S3Upload,
  TrackSource,
  WebhookReceiver,
} from 'livekit-server-sdk';
import {
  getApproved2027MeetingByDate,
  resolveConnectDayAgenda,
} from '../src/lib/fortnightly2027Calendar';
import {
  AUTO_SCHEDULED_MEETING_MARKER,
  evaluateConnectMeetingActivationGate,
  evaluateConnectMeetingJoinWindow,
  formatIsoToEatDateTime,
  isConnectParticipantFresh,
} from '../src/lib/connectHelpers';
import {
  buildDeterministicSavaMinutesDraft,
  deriveAttendanceRosterForDate,
  extractMeetingInsightsFromTranscript,
  generateNextMeetingCode,
} from '../src/lib/minutesGenerator';
import {
  computeVerifiedMpesaHoldingForMshwariDeposit,
  resolveWeeklyTreasuryReminderWave,
} from '../src/lib/treasuryEngine';
import { isExcludedDuplicateMemberAccount } from '../src/lib/memberVisibility';
import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  DirectoryMember,
  LedgerTransaction,
  MeetingResponseRecord,
  TreasurerSubmissionRecord,
  TreasuryCommandRecord,
} from '../src/types/portal';

const FIREBASE_PROJECT_ID = 'success-allies-2026-za';
const CONNECT_CANONICAL_ORIGIN = 'https://success-allies-2026-za.web.app';
const ALLOWED_MEMBER_ROLES = new Set([
  'member',
  'secretary',
  'treasurer',
  'assistant_treasurer',
  'chairperson',
  'admin',
]);
const OFFICER_CREATOR_ROLES = new Set(['chairperson', 'secretary', 'admin']);
const CHAIR_ADMIN_ROLES = new Set(['chairperson', 'admin']);

function getFirebaseAdminAuth() {
  const existing = getApps().find((a) => a.name === 'connect-verifier');
  const app =
    existing ||
    initializeApp(
      {
        projectId: FIREBASE_PROJECT_ID,
      },
      'connect-verifier'
    );
  return getAuth(app);
}

function getOptionalAdminFirestore() {
  const rawJson = cleanEnv(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };
    if (!parsed.client_email || !parsed.private_key) return null;
    const existing = getApps().find((a) => a.name === 'connect-scheduler');
    const app =
      existing ||
      initializeApp(
        {
          credential: cert({
            projectId: parsed.project_id || FIREBASE_PROJECT_ID,
            clientEmail: parsed.client_email,
            privateKey: parsed.private_key.replace(/\\n/g, '\n'),
          }),
          projectId: parsed.project_id || FIREBASE_PROJECT_ID,
        },
        'connect-scheduler'
      );
    return getFirestore(app);
  } catch {
    return null;
  }
}

export type ScheduledMondayWave = '08:10_EAT' | '20:30_EAT' | '21:00_EAT';

export interface ScheduledDispatchPlan {
  mondayIso: string;
  wave: ScheduledMondayWave;
  waveSlug: '0810' | '2030' | '2100';
  meetingTitle: string;
  agenda: string;
  noticeDocId: string;
  announcementTitle: string;
  announcementBody: string;
  opensAtIso: string;
  opensAtEatLabel: string;
  smsEventPrefix: string;
  scheduledStartTimeEat: string;
}

export function resolveScheduledMondayWave(
  nowMs: number,
  explicitWave?: string
): {
  isMeetingMonday: boolean;
  mondayIso: string;
  eatTimeLabel: string;
  wave: ScheduledMondayWave | null;
  reason: string;
} {
  // Africa/Nairobi is fixed UTC+3 year-round (no DST)
  const eatDate = new Date(nowMs + 3 * 3600 * 1000);
  const year = eatDate.getUTCFullYear();
  const month = String(eatDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(eatDate.getUTCDate()).padStart(2, '0');
  const mondayIso = `${year}-${month}-${day}`;
  const hours = eatDate.getUTCHours();
  const minutes = eatDate.getUTCMinutes();
  const secondsOfDay = hours * 3600 + minutes * 60 + eatDate.getUTCSeconds();
  const eatTimeLabel = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')} EAT`;
  const dayOfWeek = eatDate.getUTCDay(); // 1 = Monday

  if (dayOfWeek !== 1) {
    return {
      isMeetingMonday: false,
      mondayIso,
      eatTimeLabel,
      wave: null,
      reason: `${mondayIso} (${eatTimeLabel}) is not a Monday meeting day.`,
    };
  }

  const slot = getApproved2027MeetingByDate(mondayIso);
  if (!slot) {
    return {
      isMeetingMonday: false,
      mondayIso,
      eatTimeLabel,
      wave: null,
      reason: `${mondayIso} is an off-week Monday with no scheduled fortnightly sitting.`,
    };
  }

  const allowedWaves = new Set<ScheduledMondayWave>(['08:10_EAT', '20:30_EAT', '21:00_EAT']);
  if (explicitWave && allowedWaves.has(explicitWave as ScheduledMondayWave)) {
    return {
      isMeetingMonday: true,
      mondayIso,
      eatTimeLabel,
      wave: explicitWave as ScheduledMondayWave,
      reason: '',
    };
  }

  if (secondsOfDay >= 21 * 3600) {
    return { isMeetingMonday: true, mondayIso, eatTimeLabel, wave: '21:00_EAT', reason: '' };
  }
  if (secondsOfDay >= 20 * 3600 + 30 * 60) {
    return { isMeetingMonday: true, mondayIso, eatTimeLabel, wave: '20:30_EAT', reason: '' };
  }
  // Open morning wave at 07:50 AM EAT so scheduled links & notifications are published cleanly before 8:10 AM EAT
  if (secondsOfDay >= 7 * 3600 + 50 * 60) {
    return { isMeetingMonday: true, mondayIso, eatTimeLabel, wave: '08:10_EAT', reason: '' };
  }

  return {
    isMeetingMonday: true,
    mondayIso,
    eatTimeLabel,
    wave: null,
    reason: `Before the first scheduled dispatch window (07:50 AM EAT — ready before 8:10 AM EAT; current time ${eatTimeLabel}).`,
  };
}

export function buildScheduledDispatchPlan(
  mondayIso: string,
  wave: ScheduledMondayWave,
  joinUrl = `${CONNECT_CANONICAL_ORIGIN}/connect`
): ScheduledDispatchPlan | null {
  const slot = getApproved2027MeetingByDate(mondayIso);
  if (!slot) return null;
  const waveSlug = wave === '08:10_EAT' ? '0810' : wave === '20:30_EAT' ? '2030' : '2100';
  const [y, m, d] = mondayIso.split('-').map(Number);
  const opensAtIso = new Date(Date.UTC(y, m - 1, d, 18, 0, 0, 0)).toISOString();
  const opensAtEatLabel = `${mondayIso} · 9:00 PM EAT`;
  const heading =
    wave === '08:10_EAT'
      ? `Morning Agenda & Meeting Link — ${mondayIso}`
      : wave === '20:30_EAT'
        ? `8:30 PM Reminder — Same Agenda & Link (${mondayIso})`
        : `Meeting Link Now Active (Starts 9:10 PM EAT) — ${mondayIso}`;
  const statusLine =
    wave === '21:00_EAT'
      ? 'The meeting room link is NOW ACTIVE (early entry open from 9:00 PM EAT; official start 9:10 PM EAT).'
      : 'This scheduled link will NOT be active until 9:00 PM EAT today (official start 9:10 PM EAT).';
  const tagLine = `[ALLYMEMBER_MEETING_NOTICE | WAVE=${wave} | OPENS=21:00_EAT | START=21:10_EAT | LINK=${joinUrl} | CADENCE=FORTNIGHTLY_14D]`;
  const fullBody = `${heading}\n\n${statusLine}\n\nJoin Link: ${joinUrl}\n\nAgenda:\n${slot.defaultAgenda}\n\n${tagLine}`;

  return {
    mondayIso,
    wave,
    waveSlug,
    meetingTitle: slot.title,
    agenda: slot.defaultAgenda,
    noticeDocId: `auto_meet_${mondayIso}_${waveSlug}`,
    announcementTitle: heading.slice(0, 140),
    announcementBody: fullBody.slice(0, 2000),
    opensAtIso,
    opensAtEatLabel,
    smsEventPrefix: `auto_meet_${mondayIso}_${waveSlug}`,
    scheduledStartTimeEat: '21:10',
  };
}

function timingSafeSecretEquals(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
  displayName: string;
  role: string;
  status: string;
  memberCode: string;
}

interface AuthenticatedRequest extends Request {
  caller?: VerifiedCaller;
}

function cleanEnv(val?: string): string {
  return (val || '').replace(/^['"\s]+|['"\s]+$/g, '').trim();
}

function getEnvFlexible(names: string[]): string {
  for (const name of names) {
    const direct = cleanEnv(process.env[name]);
    if (direct) return direct;
  }
  const wanted = new Set(names.map((n) => n.trim().toUpperCase()));
  for (const [k, v] of Object.entries(process.env)) {
    if (wanted.has(k.trim().toUpperCase())) {
      const cleaned = cleanEnv(v);
      if (cleaned) return cleaned;
    }
  }
  return '';
}

const DEFAULT_PUBLIC_LIVEKIT_URL = 'wss://success-allies-connect-jl0rojw9.livekit.cloud';

export function getLiveKitConfig() {
  const wsUrl =
    getEnvFlexible([
      'LIVEKIT_URL',
      'LIVEKIT_URI',
      'LIVEKIT_WS_URL',
      'LIVEKIT_SERVER_URL',
      'LIVEKIT_HOST',
      'LIVEKITURL',
      'VITE_LIVEKIT_URL',
    ]) || DEFAULT_PUBLIC_LIVEKIT_URL;
  const apiKey = getEnvFlexible(['LIVEKIT_API_KEY']);
  const apiSecret = getEnvFlexible(['LIVEKIT_API_SECRET']);
  const httpHost = wsUrl
    ? wsUrl.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://')
    : '';

  const recordingBucket = cleanEnv(process.env.CONNECT_RECORDING_BUCKET);
  const recordingRegion = cleanEnv(process.env.CONNECT_RECORDING_REGION) || 'auto';
  const recordingEndpoint = cleanEnv(process.env.CONNECT_RECORDING_ENDPOINT);
  const recordingAccessKey = cleanEnv(process.env.CONNECT_RECORDING_ACCESS_KEY);
  const recordingSecretKey = cleanEnv(process.env.CONNECT_RECORDING_SECRET_KEY);
  const recordingGcpCreds = cleanEnv(process.env.CONNECT_RECORDING_GCP_CREDENTIALS_JSON);
  const storageQuotaMb = Math.max(256, Number(process.env.CONNECT_STORAGE_QUOTA_MB || 5120) || 5120);

  const livekitReady = Boolean(wsUrl && apiKey && apiSecret);
  const s3StorageReady = Boolean(recordingBucket && recordingAccessKey && recordingSecretKey);
  const gcpStorageReady = Boolean(recordingBucket && recordingGcpCreds);
  const egressStorageReady = s3StorageReady || gcpStorageReady;

  return {
    wsUrl,
    httpHost,
    apiKey,
    apiSecret,
    recordingBucket,
    recordingRegion,
    recordingEndpoint,
    recordingAccessKey,
    recordingSecretKey,
    recordingGcpCreds,
    storageQuotaMb,
    livekitReady,
    s3StorageReady,
    gcpStorageReady,
    egressStorageReady,
  };
}

export function generateCryptographicMeetingId(): string {
  // Unpredictable 128-bit URL-safe identifier prefixed with sac_
  return `sac_${crypto.randomBytes(16).toString('base64url')}`;
}

export function buildMeetingJoinUrl(meetingId: string): string {
  const origin = cleanEnv(process.env.CONNECT_PUBLIC_ORIGIN) || CONNECT_CANONICAL_ORIGIN;
  return `${origin.replace(/\/+$/, '')}/meeting/${encodeURIComponent(meetingId)}`;
}

// ---------------------------------------------------------------------------
// Firestore REST Helpers (uses caller's verified Bearer ID token — zero IAM)
// ---------------------------------------------------------------------------

type FirestoreFieldValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null }
  | { arrayValue: { values?: FirestoreFieldValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreFieldValue> } };

function decodeFirestoreValue(val: FirestoreFieldValue | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((v) => decodeFirestoreValue(v));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function encodeFirestoreValue(val: unknown): FirestoreFieldValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreFieldValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeFirestoreDoc(doc: {
  name?: string;
  fields?: Record<string, FirestoreFieldValue>;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (doc.name) {
    const segments = doc.name.split('/');
    out.id = segments[segments.length - 1];
  }
  for (const [k, v] of Object.entries(doc.fields || {})) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

async function firestoreGetDoc(
  collectionPath: string,
  docId: string,
  idToken: string
): Promise<Record<string, unknown> | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/${collectionPath}/${encodeURIComponent(docId)}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Firestore read failed (${resp.status}): ${txt}`);
  }
  const json = (await resp.json()) as {
    name?: string;
    fields?: Record<string, FirestoreFieldValue>;
  };
  return decodeFirestoreDoc(json);
}

async function firestoreQueryCollection(
  collectionId: string,
  filters: Array<{ field: string; op: 'EQUAL' | 'IN'; value: unknown }>,
  idToken: string,
  limit = 100
): Promise<Array<Record<string, unknown>>> {
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery`;
  const whereClause =
    filters.length === 1
      ? {
          fieldFilter: {
            field: { fieldPath: filters[0].field },
            op: filters[0].op,
            value: encodeFirestoreValue(filters[0].value),
          },
        }
      : filters.length > 1
        ? {
            compositeFilter: {
              op: 'AND',
              filters: filters.map((f) => ({
                fieldFilter: {
                  field: { fieldPath: f.field },
                  op: f.op,
                  value: encodeFirestoreValue(f.value),
                },
              })),
            },
          }
        : undefined;

  const body = {
    structuredQuery: {
      from: [{ collectionId }],
      ...(whereClause ? { where: whereClause } : {}),
      limit,
    },
  };

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Firestore query failed (${resp.status}): ${txt}`);
  }
  const rows = (await resp.json()) as Array<{
    document?: { name?: string; fields?: Record<string, FirestoreFieldValue> };
  }>;
  return rows.filter((r) => Boolean(r.document)).map((r) => decodeFirestoreDoc(r.document!));
}

async function firestoreCommitWrite(
  writes: Array<
    | {
        type: 'create' | 'set';
        collection: string;
        docId: string;
        data: Record<string, unknown>;
        serverTimestampFields?: string[];
      }
    | {
        type: 'patch';
        collection: string;
        docId: string;
        data: Record<string, unknown>;
        updateMask: string[];
        serverTimestampFields?: string[];
      }
  >,
  idToken: string
): Promise<void> {
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`;
  const formattedWrites = writes.map((w) => {
    const docName = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/${w.collection}/${w.docId}`;
    const fields: Record<string, FirestoreFieldValue> = {};
    for (const [k, v] of Object.entries(w.data)) {
      if (v !== undefined) fields[k] = encodeFirestoreValue(v);
    }
    const fieldTransforms = (w.serverTimestampFields || []).map((fieldPath) => ({
      fieldPath,
      setToServerValue: 'REQUEST_TIME',
    }));

    return {
      update: {
        name: docName,
        fields,
      },
      ...(w.type === 'patch' ? { updateMask: { fieldPaths: w.updateMask } } : {}),
      ...(w.type === 'create' ? { currentDocument: { exists: false } } : {}),
      ...(fieldTransforms.length > 0 ? { updateTransforms: fieldTransforms } : {}),
    };
  });

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes: formattedWrites }),
  });

  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Firestore commit failed (${resp.status}): ${txt}`);
  }
}

// ---------------------------------------------------------------------------
// S3 / GCS Interop SigV4 Signed URL Generator (Short-Lived Playback Links)
// ---------------------------------------------------------------------------

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function sha256Hex(data: string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function createPresignedS3GetUrl(params: {
  bucket: string;
  key: string;
  region: string;
  endpoint?: string;
  accessKey: string;
  secretKey: string;
  expiresInSeconds?: number;
  responseContentDisposition?: string;
}): string {
  const expires = Math.max(60, Math.min(900, params.expiresInSeconds ?? 600));
  const region = params.region || 'auto';
  const normalizedKey = params.key.replace(/^\/+/, '');
  const rawEndpoint = (params.endpoint || `https://s3.${region}.amazonaws.com`).replace(/\/+$/, '');
  const parsed = new URL(rawEndpoint);
  const host = `${params.bucket}.${parsed.host}`;
  const isPathStyle =
    parsed.host.includes('storage.googleapis.com') ||
    parsed.host.includes('r2.cloudflarestorage.com') ||
    Boolean(params.endpoint);

  const effectiveHost = isPathStyle ? parsed.host : host;
  const canonicalUri = isPathStyle
    ? `/${params.bucket}/${normalizedKey.split('/').map(encodeURIComponent).join('/')}`
    : `/${normalizedKey.split('/').map(encodeURIComponent).join('/')}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;

  const queryParams = new URLSearchParams();
  queryParams.set('X-Amz-Algorithm', 'AWS4-HMAC-SHA256');
  queryParams.set('X-Amz-Credential', `${params.accessKey}/${credentialScope}`);
  queryParams.set('X-Amz-Date', amzDate);
  queryParams.set('X-Amz-Expires', String(expires));
  queryParams.set('X-Amz-SignedHeaders', 'host');
  if (params.responseContentDisposition) {
    queryParams.set('response-content-disposition', params.responseContentDisposition);
  }

  const sortedEntries = [...queryParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  const canonicalQuery = sortedEntries
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const canonicalHeaders = `host:${effectiveHost}\n`;
  const canonicalRequest = [
    'GET',
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${params.secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = hmacSha256(kSigning, stringToSign).toString('hex');

  return `${parsed.protocol}//${effectiveHost}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function deleteS3Object(params: {
  bucket: string;
  key: string;
  region: string;
  endpoint?: string;
  accessKey: string;
  secretKey: string;
}): Promise<boolean> {
  const region = params.region || 'auto';
  const normalizedKey = params.key.replace(/^\/+/, '');
  const rawEndpoint = (params.endpoint || `https://s3.${region}.amazonaws.com`).replace(/\/+$/, '');
  const parsed = new URL(rawEndpoint);
  const isPathStyle =
    parsed.host.includes('storage.googleapis.com') ||
    parsed.host.includes('r2.cloudflarestorage.com') ||
    Boolean(params.endpoint);
  const effectiveHost = isPathStyle ? parsed.host : `${params.bucket}.${parsed.host}`;
  const canonicalUri = isPathStyle
    ? `/${params.bucket}/${normalizedKey.split('/').map(encodeURIComponent).join('/')}`
    : `/${normalizedKey.split('/').map(encodeURIComponent).join('/')}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const payloadHash = sha256Hex('');
  const canonicalHeaders = `host:${effectiveHost}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [
    'DELETE',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${params.secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = hmacSha256(kSigning, stringToSign).toString('hex');

  const resp = await fetch(`${parsed.protocol}//${effectiveHost}${canonicalUri}`, {
    method: 'DELETE',
    headers: {
      Host: effectiveHost,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  });
  return resp.ok || resp.status === 404;
}

// ---------------------------------------------------------------------------
// Auth & CORS Middleware
// ---------------------------------------------------------------------------

function buildAllowedOrigins(): Set<string> {
  const allowed = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    CONNECT_CANONICAL_ORIGIN,
    'https://success-allies-2026-za.firebaseapp.com',
  ]);
  for (const candidateUrl of [cleanEnv(process.env.APP_URL), cleanEnv(process.env.RENDER_EXTERNAL_URL)]) {
    if (candidateUrl) {
      try {
        allowed.add(new URL(candidateUrl).origin);
      } catch {
        // Ignore invalid URL
      }
    }
  }
  const extra = cleanEnv(process.env.CONNECT_ALLOWED_ORIGINS);
  if (extra) {
    for (const part of extra.split(',')) {
      const trimmed = part.trim();
      if (trimmed) allowed.add(trimmed);
    }
  }
  return allowed;
}

export function connectCorsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (origin) {
    const allowed = buildAllowedOrigins();
    if (allowed.has(origin) || /^https:\/\/[a-z0-9-]+\.run\.app$/i.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    }
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

async function requireApprovedMember(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      res.status(401).json({ error: 'Authentication required. Please sign in to Success Allies.' });
      return;
    }
    const idToken = match[1].trim();
    const decoded: DecodedIdToken = await getFirebaseAdminAuth().verifyIdToken(idToken, false);
    if (!decoded.email_verified) {
      res.status(403).json({
        error: 'Email verification is required before accessing Success Allies Connect.',
      });
      return;
    }

    const userDoc = await firestoreGetDoc('users', decoded.uid, idToken);
    if (!userDoc) {
      res.status(403).json({
        error: 'Your Success Allies member profile was not found in the active registry.',
      });
      return;
    }

    const status = String(userDoc.status || '');
    const role = String(userDoc.role || '');
    if (status !== 'approved' || !ALLOWED_MEMBER_ROLES.has(role)) {
      res.status(403).json({
        error:
          status === 'suspended' || status === 'rejected'
            ? 'This account is not active in Success Allies Group.'
            : 'Membership approval from the Chairperson is required before joining meetings.',
      });
      return;
    }

    req.caller = {
      uid: decoded.uid,
      email: decoded.email || '',
      emailVerified: Boolean(decoded.email_verified),
      idToken,
      displayName: String(userDoc.displayName || 'Success Allies Member'),
      role,
      status,
      memberCode: String(userDoc.memberCode || ''),
    };
    next();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Invalid or expired session token.';
    res.status(401).json({ error: msg });
  }
}

export function resolveLiveKitRolePermissions(params: {
  role: string;
  allowMemberScreenShare: boolean;
  secretaryCanRecord: boolean;
  allowedPresenterUids: string[];
  uid: string;
}): {
  canPublish: boolean;
  canSubscribe: boolean;
  canPublishData: boolean;
  roomAdmin: boolean;
  roomRecord: boolean;
  canScreenShare: boolean;
} {
  const isChairOrAdmin = CHAIR_ADMIN_ROLES.has(params.role);
  const isSecretary = params.role === 'secretary';
  const isTreasurer = params.role === 'treasurer' || params.role === 'assistant_treasurer';
  const isExplicitPresenter = params.allowedPresenterUids.includes(params.uid);

  return {
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    roomAdmin: isChairOrAdmin,
    roomRecord: isChairOrAdmin || (isSecretary && params.secretaryCanRecord),
    canScreenShare:
      isChairOrAdmin ||
      isSecretary ||
      isTreasurer ||
      params.allowMemberScreenShare ||
      isExplicitPresenter,
  };
}

export interface ConnectRouterDeps {
  getDoc?: typeof firestoreGetDoc;
  queryCollection?: typeof firestoreQueryCollection;
  commitWrite?: typeof firestoreCommitWrite;
  verifyCallerMiddleware?: (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => Promise<void> | void;
  listLiveKitParticipants?: (
    cfg: ReturnType<typeof getLiveKitConfig>,
    roomName: string
  ) => Promise<Array<{ identity: string }>>;
  deleteLiveKitRoom?: (
    cfg: ReturnType<typeof getLiveKitConfig>,
    roomName: string
  ) => Promise<void>;
  stopEgressById?: (
    cfg: ReturnType<typeof getLiveKitConfig>,
    egressId: string
  ) => Promise<{ fileSizeBytes: number; durationSeconds: number }>;
  getNowMs?: () => number;
}

export function createConnectRouter(deps: ConnectRouterDeps = {}): express.Router {
  const router = express.Router();
  router.use(connectCorsMiddleware);

  const dbGetDoc = deps.getDoc || firestoreGetDoc;
  const dbQuery = deps.queryCollection || firestoreQueryCollection;
  const dbCommit = deps.commitWrite || firestoreCommitWrite;
  const authMiddleware = deps.verifyCallerMiddleware || requireApprovedMember;
  const nowMsFn = deps.getNowMs || (() => Date.now());

  const listRoomParticipantsSafe = async (
    cfg: ReturnType<typeof getLiveKitConfig>,
    roomName: string
  ): Promise<{ reachable: boolean; participants: Array<{ identity: string }> }> => {
    if (deps.listLiveKitParticipants) {
      try {
        const participants = await deps.listLiveKitParticipants(cfg, roomName);
        return { reachable: true, participants };
      } catch {
        return { reachable: false, participants: [] };
      }
    }
    if (!cfg.livekitReady) {
      return { reachable: false, participants: [] };
    }
    try {
      const roomService = new RoomServiceClient(cfg.httpHost, cfg.apiKey, cfg.apiSecret);
      const participants = await roomService.listParticipants(roomName);
      return { reachable: true, participants };
    } catch {
      return { reachable: false, participants: [] };
    }
  };

  const deleteRoomSafe = async (
    cfg: ReturnType<typeof getLiveKitConfig>,
    roomName: string
  ): Promise<void> => {
    if (deps.deleteLiveKitRoom) {
      await deps.deleteLiveKitRoom(cfg, roomName).catch(() => undefined);
      return;
    }
    if (!cfg.livekitReady) return;
    try {
      const roomService = new RoomServiceClient(cfg.httpHost, cfg.apiKey, cfg.apiSecret);
      await roomService.deleteRoom(roomName);
    } catch {
      // Room may already be closed
    }
  };

  const buildExpireAndStopRecordingWrites = async (params: {
    meeting: Record<string, unknown>;
    meetingId: string;
    cfg: ReturnType<typeof getLiveKitConfig>;
    idToken: string;
    nowIso: string;
    endedByUid: string;
    endedByName: string;
  }): Promise<Parameters<typeof firestoreCommitWrite>[0]> => {
    const writes: Parameters<typeof firestoreCommitWrite>[0] = [];
    const activeRecordingId = String(params.meeting.activeRecordingId || '').trim();
    const prevRecCount = Number(params.meeting.recordingCount || 0);
    let stoppedRecording = false;

    if (activeRecordingId) {
      const recDoc = await dbGetDoc('connectRecordings', activeRecordingId, params.idToken).catch(
        () => null
      );
      if (recDoc) {
        let fileSizeBytes = Number(recDoc.fileSizeBytes || 0);
        let durationSeconds = Number(recDoc.durationSeconds || 0);
        let finalStatus: 'completed' | 'failed' = recDoc.startedAtIso ? 'completed' : 'failed';
        if (recDoc.egressId) {
          if (deps.stopEgressById) {
            try {
              const info = await deps.stopEgressById(params.cfg, String(recDoc.egressId));
              fileSizeBytes = info.fileSizeBytes;
              durationSeconds = info.durationSeconds;
            } catch {
              finalStatus = recDoc.startedAtIso ? 'completed' : 'failed';
            }
          } else if (params.cfg.livekitReady) {
            try {
              const egressClient = new EgressClient(
                params.cfg.httpHost,
                params.cfg.apiKey,
                params.cfg.apiSecret
              );
              const info = await egressClient.stopEgress(String(recDoc.egressId));
              const fileRes = info.fileResults?.[0];
              if (fileRes) {
                fileSizeBytes = Number(fileRes.size || 0);
                durationSeconds = Math.round(Number(fileRes.duration || 0) / 1_000_000_000);
              }
            } catch {
              finalStatus = recDoc.startedAtIso ? 'completed' : 'failed';
            }
          }
        }
        stoppedRecording = true;
        writes.push({
          type: 'patch',
          collection: 'connectRecordings',
          docId: activeRecordingId,
          data: {
            status: finalStatus,
            endedAtIso: params.nowIso,
            fileSizeBytes,
            durationSeconds,
          },
          updateMask: [
            'status',
            'endedAtIso',
            'fileSizeBytes',
            'durationSeconds',
            'updatedAt',
          ],
          serverTimestampFields: ['updatedAt'],
        });
      }
    }

    writes.push({
      type: 'patch',
      collection: 'connectMeetings',
      docId: params.meetingId,
      data: {
        status: 'ended',
        endedAtIso: params.nowIso,
        endedByUid: params.endedByUid,
        endedByName: params.endedByName.slice(0, 80),
        recordingActive: false,
        activeRecordingId: '',
        ...(stoppedRecording ? { recordingCount: prevRecCount + 1 } : {}),
      },
      updateMask: [
        'status',
        'endedAtIso',
        'endedByUid',
        'endedByName',
        'recordingActive',
        'activeRecordingId',
        ...(stoppedRecording ? ['recordingCount'] : []),
        'updatedAt',
      ],
      serverTimestampFields: ['updatedAt'],
    });

    return writes;
  };

  // Secret-free readiness health check for deployment diagnostics
  router.get('/health', (_req, res) => {
    const cfg = getLiveKitConfig();
    const geminiReady = Boolean(getEnvFlexible(['GEMINI_API_KEY', 'API_KEY']));
    const livekitEnvKeyNames = Object.keys(process.env).filter((k) => /livekit/i.test(k));
    res.json({
      ok: true,
      livekitReady: cfg.livekitReady,
      hasLivekitUrl: Boolean(cfg.wsUrl),
      hasLivekitKey: Boolean(cfg.apiKey),
      hasLivekitSecret: Boolean(cfg.apiSecret),
      livekitEnvKeyNames,
      geminiReady,
      egressStorageReady: cfg.egressStorageReady,
    });
  });

  // LiveKit Webhook endpoint (verified using LIVEKIT_API_KEY + LIVEKIT_API_SECRET)
  router.post(
    '/webhooks/livekit',
    express.raw({ type: ['application/webhook+json', 'application/json'] }),
    async (req, res) => {
      const cfg = getLiveKitConfig();
      if (!cfg.livekitReady) {
        res.status(503).json({ error: 'LiveKit credentials not configured.' });
        return;
      }
      try {
        const receiver = new WebhookReceiver(cfg.apiKey, cfg.apiSecret);
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body.toString('utf8')
          : JSON.stringify(req.body || {});
        const authHeader =
          typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
        const event = await receiver.receive(rawBody, authHeader);
        res.json({ received: true, event: event.event, id: event.id });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Invalid LiveKit webhook signature.';
        res.status(401).json({ error: msg });
      }
    }
  );

  router.use(express.json({ limit: '10mb' }));

  // 0. Free External Scheduler / GitHub Actions Endpoint (Secret-Protected, Zero Paid Cron)
  router.post('/run-scheduled-dispatch', async (req, res) => {
    const expectedSecret = cleanEnv(process.env.CONNECT_DISPATCH_SECRET);
    if (!expectedSecret) {
      res.status(503).json({
        error: 'CONNECT_DISPATCH_SECRET is not configured on the server.',
      });
      return;
    }

    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const provided =
      (bearerMatch ? bearerMatch[1].trim() : '') ||
      String(req.headers['x-dispatch-secret'] || '').trim();
    if (!timingSafeSecretEquals(provided, expectedSecret)) {
      res.status(401).json({ error: 'Invalid or missing dispatch secret.' });
      return;
    }

    const body = (req.body || {}) as {
      nowIso?: string;
      wave?: string;
      dryRun?: boolean;
    };
    const parsedNow = body.nowIso ? Date.parse(String(body.nowIso)) : Date.now();
    const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now();
    const dryRun = Boolean(body.dryRun);

    const resolved = resolveScheduledMondayWave(nowMs, body.wave ? String(body.wave) : undefined);
    if (!resolved.isMeetingMonday || !resolved.wave) {
      res.json({
        ok: true,
        skipped: true,
        mondayIso: resolved.mondayIso,
        eatTimeLabel: resolved.eatTimeLabel,
        reason: resolved.reason,
      });
      return;
    }

    const previewPlan = buildScheduledDispatchPlan(resolved.mondayIso, resolved.wave);
    if (!previewPlan) {
      res.json({
        ok: true,
        skipped: true,
        mondayIso: resolved.mondayIso,
        reason: 'No approved fortnightly agenda found for this date.',
      });
      return;
    }

    if (dryRun) {
      res.json({
        ok: true,
        dryRun: true,
        skipped: false,
        wakeUpOk: true,
        plan: previewPlan,
        activationGate: evaluateConnectMeetingActivationGate(
          {
            description: `${AUTO_SCHEDULED_MEETING_MARKER} Automated fortnightly meeting.`,
            scheduledDate: resolved.mondayIso,
            startTime: '21:10',
            status: 'scheduled',
          },
          nowMs
        ),
      });
      return;
    }

    const adminDb = getOptionalAdminFirestore();
    if (!adminDb) {
      res.status(202).json({
        ok: true,
        wakeUpOk: true,
        persistenceReady: false,
        dryRun: false,
        plan: previewPlan,
        message:
          'Server is awake, but FIREBASE_SERVICE_ACCOUNT_JSON is not set yet. Notices will still dispatch automatically when an approved member opens the portal, or immediately once a free Firebase Service Account JSON is added.',
      });
      return;
    }

    try {
      const sameDateSnap = await adminDb
        .collection('connectMeetings')
        .where('scheduledDate', '==', resolved.mondayIso)
        .limit(10)
        .get();
      let meetingDoc = sameDateSnap.docs.find((d) => {
        const data = d.data();
        return data.status !== 'ended' && data.status !== 'cancelled' && Boolean(data.joinUrl);
      });

      let meetingId: string;
      let joinUrl: string;
      let reusedExisting = false;
      const nowIso = new Date(nowMs).toISOString();

      if (meetingDoc) {
        const data = meetingDoc.data();
        meetingId = String(data.meetingId || meetingDoc.id);
        const existingJoin = String(data.joinUrl || '');
        joinUrl = existingJoin.includes('/meeting/')
          ? existingJoin
          : buildMeetingJoinUrl(meetingId);
        reusedExisting = true;
      } else {
        meetingId = generateCryptographicMeetingId();
        joinUrl = buildMeetingJoinUrl(meetingId);
        await adminDb.collection('connectMeetings').doc(meetingId).set({
          meetingId,
          roomName: meetingId,
          joinUrl,
          title: previewPlan.meetingTitle.slice(0, 140),
          description: `${AUTO_SCHEDULED_MEETING_MARKER} Automated fortnightly sitting scheduled for ${resolved.mondayIso}. Link activates at 9:00 PM EAT (meeting starts 9:10 PM EAT).`,
          agenda: previewPlan.agenda.slice(0, 2000),
          scheduledDate: resolved.mondayIso,
          startTime: '21:10',
          expectedDurationMinutes: 60,
          status: 'scheduled',
          admissionMode: 'approved_members',
          allowMemberScreenShare: false,
          secretaryCanRecord: true,
          allowedPresenterUids: [],
          admittedUids: [],
          activeRecordingId: '',
          recordingActive: false,
          recordingCount: 0,
          minutesGenerated: false,
          linkedMinutesId: '',
          createdByUid: 'system_scheduler',
          createdByName: 'Success Allies Scheduler',
          createdByRole: 'admin',
          createdAtIso: nowIso,
          startedAtIso: '',
          endedAtIso: '',
          endedByUid: '',
          endedByName: '',
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      const finalPlan = buildScheduledDispatchPlan(resolved.mondayIso, resolved.wave, joinUrl)!;
      const dateSlug = resolved.mondayIso.replace(/[^a-zA-Z0-9_-]/g, '_');
      const clientNoticeId = `monday_notice_${finalPlan.waveSlug}_${dateSlug}`;
      const noticeRef = adminDb.collection('announcements').doc(finalPlan.noticeDocId);
      const clientNoticeRef = adminDb.collection('announcements').doc(clientNoticeId);

      // Load approved members for recipient tracking & AllyMember push notification fan-out
      const dirSnap = await adminDb
        .collection('directory')
        .where('status', '==', 'approved')
        .get();
      const approvedMembers = dirSnap.docs
        .map((docSnap) => {
          const d = docSnap.data() || {};
          const uid = String(d.uid || docSnap.id || '').trim();
          const role = String(d.role || 'member').trim().slice(0, 32) || 'member';
          const displayName = String(d.displayName || '').trim();
          const mpesaName = String(d.mpesaName || '').trim();
          const excludeFromGroupCounts = d.excludeFromGroupCounts === true;
          return { uid, role, displayName, mpesaName, excludeFromGroupCounts };
        })
        .filter(
          (m) =>
            /^[a-zA-Z0-9_-]{2,128}$/.test(m.uid) &&
            !isExcludedDuplicateMemberAccount(m)
        );
      const recipientUids = approvedMembers.map((m) => m.uid).slice(0, 150);

      const [existingNotice, existingClientNotice] = await Promise.all([
        noticeRef.get(),
        clientNoticeRef.get(),
      ]);
      let announcementCreated = false;
      if (!existingNotice.exists && !existingClientNotice.exists) {
        await noticeRef.set({
          title: finalPlan.announcementTitle.slice(0, 140),
          body: finalPlan.announcementBody.slice(0, 2000),
          category: 'meeting',
          pinned: true,
          authorUid: 'system_scheduler',
          authorName: 'Success Allies Scheduler',
          authorRole: 'admin',
          intendedAudience: 'all_approved',
          recipientUids,
          publishedAtIso: nowIso,
          publishedAtEatLabel: formatIsoToEatDateTime(nowIso),
          status: 'active',
          archivedAtIso: '',
          archivedByUid: '',
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        announcementCreated = true;
      }

      // Send deduplicated per-member notifications matching client portalService dedupeKey so AllyMember alerts every member immediately
      let notificationCount = 0;
      if (approvedMembers.length > 0) {
        const agendaCompact = finalPlan.agenda.replace(/\s+/g, ' ').slice(0, 220);
        const notifMessage = (
          `${finalPlan.meetingTitle} (${resolved.mondayIso}) starts at 9:10 PM EAT (${
            finalPlan.wave === '21:00_EAT' ? 'link active now' : 'link activates 9:00 PM EAT'
          }). Link: ${joinUrl} · Agenda: ${agendaCompact} [ALLYMEMBER_MEETING_NOTICE | WAVE=${finalPlan.wave} | OPENS=21:00_EAT | START=21:10_EAT | SOUND_ALERT=21:10_EAT | LINK=${joinUrl} | CADENCE=FORTNIGHTLY_14D]`
        ).slice(0, 600);

        const notifCandidates = approvedMembers.map((m) => {
          const rawDedupe = `monday_meet_${finalPlan.waveSlug}_${resolved.mondayIso}_${m.uid}`;
          const dedupeKey = rawDedupe.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
          return {
            member: m,
            dedupeKey,
            ref: adminDb.collection('notifications').doc(dedupeKey),
          };
        });

        const existingSnaps = await adminDb.getAll(...notifCandidates.map((c) => c.ref));
        const toCreate = notifCandidates.filter((_, idx) => !existingSnaps[idx]?.exists);
        for (let i = 0; i < toCreate.length; i += 400) {
          const chunk = toCreate.slice(i, i + 400);
          const batch = adminDb.batch();
          for (const item of chunk) {
            batch.set(item.ref, {
              targetUid: item.member.uid,
              targetRole: item.member.role,
              senderUid: 'system_scheduler',
              senderName: 'Success Allies Scheduler',
              category: 'system',
              title: finalPlan.announcementTitle.slice(0, 140),
              message: notifMessage,
              relatedEntityType: 'meeting',
              relatedEntityId: meetingId.slice(0, 128),
              dedupeKey: item.dedupeKey,
              read: false,
              createdAt: FieldValue.serverTimestamp(),
            });
          }
          await batch.commit();
          notificationCount += chunk.length;
        }
      }

      res.json({
        ok: true,
        wakeUpOk: true,
        persistenceReady: true,
        reusedExisting,
        announcementCreated,
        notificationCount,
        meetingId,
        joinUrl,
        plan: finalPlan,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Scheduled dispatch failed.';
      res.status(500).json({ error: msg });
    }
  });

  // 0b. Automated Weekly Contribution Reminders (Mon 08:00 EAT) & M-Shwari Digest (Tue 09:00 EAT)
  router.post('/run-weekly-treasury-reminders', async (req, res) => {
    const expectedSecret = cleanEnv(process.env.CONNECT_DISPATCH_SECRET);
    if (!expectedSecret) {
      res.status(503).json({
        error: 'CONNECT_DISPATCH_SECRET is not configured on the server.',
      });
      return;
    }

    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const provided =
      (bearerMatch ? bearerMatch[1].trim() : '') ||
      String(req.headers['x-dispatch-secret'] || '').trim();
    if (!timingSafeSecretEquals(provided, expectedSecret)) {
      res.status(401).json({ error: 'Invalid or missing dispatch secret.' });
      return;
    }

    const body = (req.body || {}) as {
      nowIso?: string;
      wave?: string;
      dryRun?: boolean;
    };
    const parsedNow = body.nowIso ? Date.parse(String(body.nowIso)) : Date.now();
    const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now();
    const dryRun = Boolean(body.dryRun);

    const resolved = resolveWeeklyTreasuryReminderWave(
      nowMs,
      body.wave ? String(body.wave) : undefined
    );
    if (!resolved.shouldRun || !resolved.wave) {
      res.json({
        ok: true,
        skipped: true,
        ...resolved,
      });
      return;
    }

    if (dryRun) {
      res.json({
        ok: true,
        dryRun: true,
        skipped: false,
        wakeUpOk: true,
        resolved,
        scheduleSummary:
          resolved.wave === 'monday_payment_reminder'
            ? 'Sends deduplicated weekly contribution reminders to approved members who have not yet posted for this week.'
            : 'Computes verified M-Pesa holding awaiting M-Shwari transfer and notifies Treasurer / Assistant Treasurer.',
      });
      return;
    }

    const adminDb = getOptionalAdminFirestore();
    if (!adminDb) {
      res.status(202).json({
        ok: true,
        wakeUpOk: true,
        persistenceReady: false,
        dryRun: false,
        resolved,
        message:
          'Server is awake, but FIREBASE_SERVICE_ACCOUNT_JSON is not set yet. Add it to enable unattended Monday/Tuesday reminder delivery.',
      });
      return;
    }

    try {
      const dirSnap = await adminDb
        .collection('directory')
        .where('status', '==', 'approved')
        .get();
      const approvedMembers = dirSnap.docs
        .map((docSnap) => {
          const d = docSnap.data() || {};
          const uid = String(d.uid || docSnap.id || '').trim();
          const role = String(d.role || 'member').trim().slice(0, 32) || 'member';
          const displayName = String(d.displayName || 'Member').trim().slice(0, 80);
          const mpesaName = String(d.mpesaName || '').trim();
          const excludeFromGroupCounts = d.excludeFromGroupCounts === true;
          return { uid, role, displayName, mpesaName, excludeFromGroupCounts };
        })
        .filter(
          (m) =>
            /^[a-zA-Z0-9_-]{2,128}$/.test(m.uid) &&
            !isExcludedDuplicateMemberAccount(m)
        );

      if (resolved.wave === 'monday_payment_reminder') {
        // Compute current ISO Monday in EAT (UTC+3)
        const eatNow = new Date(nowMs + 3 * 60 * 60 * 1000);
        const eatDay = eatNow.getUTCDay(); // 0=Sun..6=Sat
        const diffToMon = (eatDay + 6) % 7;
        const weekMonday = new Date(eatNow.getTime() - diffToMon * 86400000)
          .toISOString()
          .slice(0, 10);

        const contribSnap = await adminDb
          .collection('contributions')
          .where('status', '==', 'posted')
          .where('weekDate', '==', weekMonday)
          .get();
        const paidUids = new Set(
          contribSnap.docs
            .map((d) => String(d.data()?.memberUid || '').trim())
            .filter(Boolean)
        );

        const unpaidMembers = approvedMembers.filter((m) => !paidUids.has(m.uid));
        const notifCandidates = unpaidMembers.map((m) => {
          const dedupeKey = `weekly_pay_rem_${resolved.eatDateIso}_${m.uid}`
            .replace(/[^a-zA-Z0-9_-]/g, '_')
            .slice(0, 128);
          return {
            member: m,
            dedupeKey,
            ref: adminDb.collection('notifications').doc(dedupeKey),
          };
        });

        let notificationCount = 0;
        if (notifCandidates.length > 0) {
          const existingSnaps = await adminDb.getAll(...notifCandidates.map((c) => c.ref));
          const toCreate = notifCandidates.filter((_, idx) => !existingSnaps[idx]?.exists);
          for (let i = 0; i < toCreate.length; i += 400) {
            const chunk = toCreate.slice(i, i + 400);
            const batch = adminDb.batch();
            for (const item of chunk) {
              batch.set(item.ref, {
                targetUid: item.member.uid,
                targetRole: item.member.role,
                senderUid: 'system_scheduler',
                senderName: 'Success Allies Treasury',
                category: 'system',
                title: `Weekly Contribution Reminder (${weekMonday})`,
                message: (
                  `Hello ${item.member.displayName}, please remember to submit your weekly Success Allies contribution via the Pay tab today. ` +
                  `Confirm your Safaricom M-Pesa SMS receipt is uploaded or detected by Ally Treasurer.`
                ).slice(0, 500),
                relatedEntityType: 'contribution',
                relatedEntityId: weekMonday,
                dedupeKey: item.dedupeKey,
                read: false,
                createdAt: FieldValue.serverTimestamp(),
              });
            }
            await batch.commit();
            notificationCount += chunk.length;
          }
        }

        res.json({
          ok: true,
          wakeUpOk: true,
          persistenceReady: true,
          wave: resolved.wave,
          eatDateIso: resolved.eatDateIso,
          weekMonday,
          totalApprovedMembers: approvedMembers.length,
          alreadyPaidCount: paidUids.size,
          notificationCount,
        });
        return;
      }

      // Tuesday 09:00 AM EAT — M-Shwari Transfer Digest for Treasurer / Assistant Treasurer
      const [contribSnap, subSnap, cmdSnap, txSnap] = await Promise.all([
        adminDb.collection('contributions').where('status', '==', 'posted').get(),
        adminDb.collection('treasurerSubmissions').where('status', '==', 'verified').get(),
        adminDb.collection('treasuryCommands').get(),
        adminDb.collection('transactions').where('status', '==', 'posted').get(),
      ]);

      const holding = computeVerifiedMpesaHoldingForMshwariDeposit({
        contributions: contribSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Record<string, unknown>),
        })) as ContributionRecord[],
        treasurerSubmissions: subSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Record<string, unknown>),
        })) as TreasurerSubmissionRecord[],
        treasuryCommands: cmdSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Record<string, unknown>),
        })) as TreasuryCommandRecord[],
        transactions: txSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Record<string, unknown>),
        })) as LedgerTransaction[],
      });

      const treasurers = approvedMembers.filter(
        (m) => m.role === 'treasurer' || m.role === 'assistant_treasurer'
      );
      let notificationCount = 0;

      if (holding.pendingDepositToMshwariKes > 0 && treasurers.length > 0) {
        const formattedAmt = `KSh ${Math.round(holding.pendingDepositToMshwariKes).toLocaleString('en-KE')}`;
        const notifCandidates = treasurers.map((m) => {
          const dedupeKey = `weekly_mshwari_dig_${resolved.eatDateIso}_${m.uid}`
            .replace(/[^a-zA-Z0-9_-]/g, '_')
            .slice(0, 128);
          return {
            member: m,
            dedupeKey,
            ref: adminDb.collection('notifications').doc(dedupeKey),
          };
        });
        const existingSnaps = await adminDb.getAll(...notifCandidates.map((c) => c.ref));
        const toCreate = notifCandidates.filter((_, idx) => !existingSnaps[idx]?.exists);
        if (toCreate.length > 0) {
          const batch = adminDb.batch();
          for (const item of toCreate) {
            batch.set(item.ref, {
              targetUid: item.member.uid,
              targetRole: item.member.role,
              senderUid: 'system_scheduler',
              senderName: 'Success Allies Treasury',
              category: 'system',
              title: `Tuesday M-Shwari Transfer Digest: ${formattedAmt}`,
              message: (
                `You have ${formattedAmt} in verified M-Pesa inflows awaiting transfer to the group M-Shwari account. ` +
                `Open Treasury Management Desk to launch the *334# deposit overlay (manual PIN entry) and confirm your updated M-Shwari balance.`
              ).slice(0, 500),
              relatedEntityType: 'treasury',
              relatedEntityId: resolved.eatDateIso,
              dedupeKey: item.dedupeKey,
              read: false,
              createdAt: FieldValue.serverTimestamp(),
            });
          }
          await batch.commit();
          notificationCount = toCreate.length;
        }
      }

      res.json({
        ok: true,
        wakeUpOk: true,
        persistenceReady: true,
        wave: resolved.wave,
        eatDateIso: resolved.eatDateIso,
        pendingDepositToMshwariKes: holding.pendingDepositToMshwariKes,
        verifiedPaymentsTotalKes: holding.verifiedPaymentsTotalKes,
        alreadyDepositedToMshwariKes: holding.alreadyDepositedToMshwariKes,
        treasurerCount: treasurers.length,
        notificationCount,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Weekly treasury reminders failed.';
      res.status(500).json({ error: msg });
    }
  });

  // 1. Readiness & Storage Configuration Status (Authenticated Approved Member)
  router.get('/status', requireApprovedMember, async (req: AuthenticatedRequest, res) => {
    const cfg = getLiveKitConfig();
    const caller = req.caller!;
    const geminiConfigured = Boolean(
      cleanEnv(process.env.GEMINI_API_KEY) || cleanEnv(process.env.API_KEY)
    );

    let usedBytes = 0;
    let recordingCount = 0;
    try {
      const recordings = await firestoreQueryCollection(
        'connectRecordings',
        [{ field: 'status', op: 'IN', value: ['starting', 'recording', 'completed'] }],
        caller.idToken,
        200
      );
      for (const r of recordings) {
        recordingCount += 1;
        usedBytes += Number(r.fileSizeBytes || 0);
      }
    } catch {
      // Non-fatal if index not deployed yet
    }

    const quotaBytes = cfg.storageQuotaMb * 1024 * 1024;
    const usedRatio = quotaBytes > 0 ? usedBytes / quotaBytes : 0;

    res.json({
      livekitConfigured: cfg.livekitReady,
      egressStorageConfigured: cfg.egressStorageReady,
      geminiConfigured,
      missingRequirements: [
        ...(!cfg.wsUrl ? ['LIVEKIT_URL (e.g. wss://your-project.livekit.cloud)'] : []),
        ...(!cfg.apiKey ? ['LIVEKIT_API_KEY'] : []),
        ...(!cfg.apiSecret ? ['LIVEKIT_API_SECRET'] : []),
        ...(!cfg.egressStorageReady
          ? ['CONNECT_RECORDING_BUCKET + S3/GCS HMAC keys (or GCP credentials JSON) for LiveKit Egress recordings']
          : []),
      ],
      storage: {
        usedBytes,
        quotaBytes,
        quotaMb: cfg.storageQuotaMb,
        recordingCount,
        warningLevel: usedRatio >= 0.9 ? 'critical' : usedRatio >= 0.75 ? 'warning' : 'ok',
      },
      caller: {
        uid: caller.uid,
        role: caller.role,
        displayName: caller.displayName,
        memberCode: caller.memberCode,
      },
    });
  });

  // 2. Create Meeting (Chairperson, Secretary, Admin only — backend enforced)
  router.post('/meetings', requireApprovedMember, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    if (!OFFICER_CREATOR_ROLES.has(caller.role)) {
      res.status(403).json({
        error: 'Only the Chairperson, Secretary, or Portal Admin can create Success Allies Connect meetings.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const title = String(body.title || '').trim();
    const description = String(body.description || '').trim();
    const agenda = String(body.agenda || '').trim();
    const scheduledDate = String(body.scheduledDate || '').trim();
    const startTime = String(body.startTime || '').trim();
    const expectedDurationMinutes = Number(body.expectedDurationMinutes || 60);
    const admissionMode =
      body.admissionMode === 'chairperson_approval' ? 'chairperson_approval' : 'approved_members';
    const allowMemberScreenShare = Boolean(body.allowMemberScreenShare);
    const secretaryCanRecord =
      body.secretaryCanRecord === undefined ? true : Boolean(body.secretaryCanRecord);

    if (title.length < 3 || title.length > 140) {
      res.status(400).json({ error: 'Meeting title must be between 3 and 140 characters.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate)) {
      res.status(400).json({ error: 'Meeting date must be formatted as YYYY-MM-DD.' });
      return;
    }
    if (startTime.length < 2 || startTime.length > 32) {
      res.status(400).json({ error: 'Starting time is required.' });
      return;
    }
    if (!Number.isFinite(expectedDurationMinutes) || expectedDurationMinutes < 10 || expectedDurationMinutes > 480) {
      res.status(400).json({ error: 'Expected duration must be between 10 and 480 minutes.' });
      return;
    }

    // Idempotent guard: if this is an auto-scheduled Monday meeting, reuse any existing
    // scheduled/live meeting on that same date so 8:10 AM / 8:30 PM / 9:00 PM EAT share ONE link.
    const isAutoScheduledReq =
      description.includes(AUTO_SCHEDULED_MEETING_MARKER) || /^Automated\s+/i.test(description);
    if (isAutoScheduledReq) {
      try {
        const sameDateDocs = await firestoreQueryCollection(
          'connectMeetings',
          [{ field: 'scheduledDate', op: 'EQUAL', value: scheduledDate }],
          caller.idToken,
          25
        );
        const existingActive = sameDateDocs.find(
          (d) => d.status !== 'ended' && d.status !== 'cancelled' && Boolean(d.joinUrl)
        );
        if (existingActive) {
          res.status(200).json({
            meeting: existingActive,
            joinUrl: String(existingActive.joinUrl),
            reusedExisting: true,
          });
          return;
        }
      } catch {
        // Non-fatal: proceed to create normally
      }
    }

    const meetingId = generateCryptographicMeetingId();
    const roomName = meetingId;
    const joinUrl = buildMeetingJoinUrl(meetingId);
    const nowIso = new Date().toISOString();

    const meetingPayload = {
      meetingId,
      roomName,
      joinUrl,
      title: title.slice(0, 140),
      description: description.slice(0, 600),
      agenda: agenda.slice(0, 2000),
      scheduledDate,
      startTime: startTime.slice(0, 32),
      expectedDurationMinutes: Math.round(expectedDurationMinutes),
      status: 'scheduled',
      admissionMode,
      allowMemberScreenShare,
      secretaryCanRecord,
      allowedPresenterUids: [],
      admittedUids: [caller.uid],
      activeRecordingId: '',
      recordingActive: false,
      recordingCount: 0,
      minutesGenerated: false,
      linkedMinutesId: '',
      createdByUid: caller.uid,
      createdByName: caller.displayName,
      createdByRole: caller.role,
      createdAtIso: nowIso,
      startedAtIso: '',
      endedAtIso: '',
      endedByUid: '',
      endedByName: '',
    };

    try {
      await firestoreCommitWrite(
        [
          {
            type: 'create',
            collection: 'connectMeetings',
            docId: meetingId,
            data: meetingPayload,
            serverTimestampFields: ['createdAt', 'updatedAt'],
          },
        ],
        caller.idToken
      );

      res.status(201).json({
        meeting: { id: meetingId, ...meetingPayload },
        joinUrl,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to save meeting.';
      res.status(500).json({ error: msg });
    }
  });

  // 3. Issue Short-Lived LiveKit Access Token (Authoritative DB Role + Membership Verification)
  router.post('/token', authMiddleware, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const cfg = getLiveKitConfig();
    if (!cfg.livekitReady) {
      const missing: string[] = [];
      if (!cfg.wsUrl) missing.push('LIVEKIT_URL');
      if (!cfg.apiKey) missing.push('LIVEKIT_API_KEY');
      if (!cfg.apiSecret) missing.push('LIVEKIT_API_SECRET');
      res.status(503).json({
        error: `LiveKit video conferencing is missing backend env var(s): ${missing.join(', ')}. Check Render Environment Variables and redeploy.`,
      });
      return;
    }

    const meetingId = String((req.body || {}).meetingId || '').trim();
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(meetingId)) {
      res.status(400).json({ error: 'Invalid meeting ID.' });
      return;
    }

    try {
      const meeting = await dbGetDoc('connectMeetings', meetingId, caller.idToken);
      if (!meeting) {
        res.status(404).json({ error: 'Meeting not found or no longer exists.' });
        return;
      }

      const nowMs = nowMsFn();
      const meetingStatus = String(meeting.status || 'scheduled');
      const joinGate = evaluateConnectMeetingJoinWindow({
        title: String(meeting.title || ''),
        description: String(meeting.description || ''),
        status: meetingStatus,
        scheduledDate: String(meeting.scheduledDate || ''),
        startTime: String(meeting.startTime || ''),
        endedByName: String(meeting.endedByName || ''),
        nowMs,
      });
      if (!joinGate.allowed) {
        res.status(joinGate.reason === 'expired' ? 410 : 403).json({
          error: joinGate.message,
          expired: joinGate.reason === 'expired',
          beforeStart: joinGate.reason === 'before_start',
        });
        return;
      }

      // If marked 'live' from an abandoned previous session whose LiveKit room is now completely empty,
      // expire the ghost link immediately rather than allowing entry to a dead room.
      if (meetingStatus === 'live') {
        const startedAtMs = Date.parse(String(meeting.startedAtIso || meeting.createdAtIso || ''));
        const pastGrace = !Number.isFinite(startedAtMs) || nowMs - startedAtMs > 45_000;
        if (pastGrace) {
          const roomName = String(meeting.roomName || meetingId);
          const roomCheck = await listRoomParticipantsSafe(cfg, roomName);
          const activeHumans = roomCheck.participants.filter(
            (p) => p.identity !== caller.uid && p.identity !== `${caller.uid}__allymember`
          );
          if (activeHumans.length === 0) {
            const nowIso = new Date(nowMs).toISOString();
            const expireWrites = await buildExpireAndStopRecordingWrites({
              meeting,
              meetingId,
              cfg,
              idToken: caller.idToken,
              nowIso,
              endedByUid: caller.uid,
              endedByName: 'System (Empty room auto-expired)',
            });
            await dbCommit(expireWrites, caller.idToken).catch(() => undefined);
            res.status(410).json({
              expired: true,
              error: `This meeting ("${String(meeting.title || 'Meeting')}") has already ended because everyone left the room. Schedule a new meeting to meet again.`,
            });
            return;
          }
        }
      }

      const admissionMode = String(meeting.admissionMode || 'approved_members');
      const admittedUids = Array.isArray(meeting.admittedUids)
        ? meeting.admittedUids.map(String)
        : [];
      const isLeader = OFFICER_CREATOR_ROLES.has(caller.role);

      if (
        admissionMode === 'chairperson_approval' &&
        !isLeader &&
        !admittedUids.includes(caller.uid)
      ) {
        res.status(403).json({
          waitingAdmission: true,
          error: 'Waiting for the Chairperson to admit you into this meeting room.',
        });
        return;
      }

      const allowMemberScreenShare = Boolean(meeting.allowMemberScreenShare);
      const secretaryCanRecord =
        meeting.secretaryCanRecord === undefined ? true : Boolean(meeting.secretaryCanRecord);
      const allowedPresenterUids = Array.isArray(meeting.allowedPresenterUids)
        ? meeting.allowedPresenterUids.map(String)
        : [];

      const perms = resolveLiveKitRolePermissions({
        role: caller.role,
        allowMemberScreenShare,
        secretaryCanRecord,
        allowedPresenterUids,
        uid: caller.uid,
      });

      const companionRoleRaw = String((req.body || {}).companionRole || '').trim();
      const companionRole =
        companionRoleRaw === 'ally_member_screenshare' || companionRoleRaw === 'ally_member_native'
          ? companionRoleRaw
          : undefined;
      const isCompanionScreenshare = companionRole === 'ally_member_screenshare';
      const participantIdentity = companionRole ? `${caller.uid}__allymember` : caller.uid;

      const at = new AccessToken(cfg.apiKey, cfg.apiSecret, {
        identity: participantIdentity,
        name: companionRole
          ? `${caller.displayName} (AllyMember)`
          : caller.displayName,
        ttl: '15m',
        metadata: JSON.stringify({
          uid: caller.uid,
          parentUid: caller.uid,
          memberCode: caller.memberCode,
          role: caller.role,
          canScreenShare: perms.canScreenShare,
          ...(companionRole
            ? { companionApp: 'ally_member', companionRole }
            : {}),
        }),
      });

      at.addGrant({
        roomJoin: true,
        room: String(meeting.roomName || meetingId),
        canPublish: isCompanionScreenshare ? perms.canScreenShare : perms.canPublish,
        ...(isCompanionScreenshare
          ? {
              canPublishSources: perms.canScreenShare
                ? [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
                : [],
            }
          : {}),
        canSubscribe: isCompanionScreenshare ? false : perms.canSubscribe,
        canPublishData: perms.canPublishData,
        roomAdmin: companionRole ? false : perms.roomAdmin,
        roomRecord: companionRole ? false : perms.roomRecord,
      });

      const token = await at.toJwt();
      res.json({
        token,
        wsUrl: cfg.wsUrl,
        roomName: String(meeting.roomName || meetingId),
        permissions: perms,
        meeting,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to issue meeting token.';
      res.status(500).json({ error: msg });
    }
  });

  // 4. Chairperson / Leader Room Controls (Server-Enforced via LiveKit RoomServiceClient)
  router.post('/controls', authMiddleware, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const body = (req.body || {}) as {
      meetingId?: string;
      action?:
        | 'mute_participant'
        | 'remove_participant'
        | 'admit_participant'
        | 'end_meeting'
        | 'toggle_member_screenshare'
        | 'grant_presenter'
        | 'revoke_presenter'
        | 'set_live';
      targetUid?: string;
      trackSid?: string;
      allowMemberScreenShare?: boolean;
    };

    const meetingId = String(body.meetingId || '').trim();
    const action = body.action;
    if (!meetingId || !action) {
      res.status(400).json({ error: 'meetingId and action are required.' });
      return;
    }

    const isChair = CHAIR_ADMIN_ROLES.has(caller.role);
    const isSecretary = caller.role === 'secretary';

    if (action === 'set_live') {
      if (!isChair && !isSecretary) {
        res.status(403).json({ error: 'Only leadership officers can start the live session.' });
        return;
      }
    } else if (!isChair) {
      res.status(403).json({
        error: 'Only the Chairperson or Portal Admin can execute room moderation controls.',
      });
      return;
    }

    try {
      const meeting = await dbGetDoc('connectMeetings', meetingId, caller.idToken);
      if (!meeting) {
        res.status(404).json({ error: 'Meeting not found.' });
        return;
      }
      const roomName = String(meeting.roomName || meetingId);
      const cfg = getLiveKitConfig();
      const nowMs = nowMsFn();
      const nowIso = new Date(nowMs).toISOString();

      if (action === 'set_live') {
        const joinGate = evaluateConnectMeetingJoinWindow({
          title: String(meeting.title || ''),
          description: String(meeting.description || ''),
          status: String(meeting.status || 'scheduled'),
          scheduledDate: String(meeting.scheduledDate || ''),
          startTime: String(meeting.startTime || ''),
          endedByName: String(meeting.endedByName || ''),
          nowMs,
        });
        if (!joinGate.allowed) {
          res.status(joinGate.reason === 'expired' ? 410 : 403).json({
            error: joinGate.message,
            expired: joinGate.reason === 'expired',
            beforeStart: joinGate.reason === 'before_start',
          });
          return;
        }
        await dbCommit(
          [
            {
              type: 'patch',
              collection: 'connectMeetings',
              docId: meetingId,
              data: {
                status: 'live',
                startedAtIso: String(meeting.startedAtIso || '') || nowIso,
              },
              updateMask: ['status', 'startedAtIso', 'updatedAt'],
              serverTimestampFields: ['updatedAt'],
            },
          ],
          caller.idToken
        );
        res.json({ ok: true, status: 'live' });
        return;
      }

      if (action === 'admit_participant') {
        const targetUid = String(body.targetUid || '').trim();
        if (!targetUid) {
          res.status(400).json({ error: 'targetUid is required.' });
          return;
        }
        const currentAdmitted = Array.isArray(meeting.admittedUids)
          ? meeting.admittedUids.map(String)
          : [];
        const updatedAdmitted = Array.from(new Set([...currentAdmitted, targetUid]));
        await firestoreCommitWrite(
          [
            {
              type: 'patch',
              collection: 'connectMeetings',
              docId: meetingId,
              data: { admittedUids: updatedAdmitted },
              updateMask: ['admittedUids', 'updatedAt'],
              serverTimestampFields: ['updatedAt'],
            },
          ],
          caller.idToken
        );
        res.json({ ok: true, admittedUids: updatedAdmitted });
        return;
      }

      if (action === 'toggle_member_screenshare') {
        const allow = Boolean(body.allowMemberScreenShare);
        await firestoreCommitWrite(
          [
            {
              type: 'patch',
              collection: 'connectMeetings',
              docId: meetingId,
              data: { allowMemberScreenShare: allow },
              updateMask: ['allowMemberScreenShare', 'updatedAt'],
              serverTimestampFields: ['updatedAt'],
            },
          ],
          caller.idToken
        );
        res.json({ ok: true, allowMemberScreenShare: allow });
        return;
      }

      if (action === 'grant_presenter' || action === 'revoke_presenter') {
        const targetUid = String(body.targetUid || '').trim();
        if (!targetUid) {
          res.status(400).json({ error: 'targetUid is required.' });
          return;
        }
        const current = Array.isArray(meeting.allowedPresenterUids)
          ? meeting.allowedPresenterUids.map(String)
          : [];
        const updated =
          action === 'grant_presenter'
            ? Array.from(new Set([...current, targetUid]))
            : current.filter((u) => u !== targetUid);
        await firestoreCommitWrite(
          [
            {
              type: 'patch',
              collection: 'connectMeetings',
              docId: meetingId,
              data: { allowedPresenterUids: updated },
              updateMask: ['allowedPresenterUids', 'updatedAt'],
              serverTimestampFields: ['updatedAt'],
            },
          ],
          caller.idToken
        );
        res.json({ ok: true, allowedPresenterUids: updated });
        return;
      }

      // LiveKit RoomService mutations require LIVEKIT credentials
      if (!cfg.livekitReady) {
        if (action === 'end_meeting') {
          const writes = await buildExpireAndStopRecordingWrites({
            meeting,
            meetingId,
            cfg,
            idToken: caller.idToken,
            nowIso,
            endedByUid: caller.uid,
            endedByName: caller.displayName,
          });
          await dbCommit(writes, caller.idToken);
          res.json({ ok: true, status: 'ended' });
          return;
        }
        res.status(503).json({ error: 'LiveKit RoomService is not configured on this server.' });
        return;
      }

      const roomService = new RoomServiceClient(cfg.httpHost, cfg.apiKey, cfg.apiSecret);

      if (action === 'mute_participant') {
        const targetUid = String(body.targetUid || '').trim();
        if (!targetUid) {
          res.status(400).json({ error: 'targetUid is required.' });
          return;
        }
        if (body.trackSid) {
          await roomService.mutePublishedTrack(roomName, targetUid, body.trackSid, true);
        } else {
          const participants = await roomService.listParticipants(roomName);
          const target = participants.find((p) => p.identity === targetUid);
          if (target) {
            for (const track of target.tracks || []) {
              if (track.type === 0) {
                // AUDIO = 0
                await roomService.mutePublishedTrack(roomName, targetUid, track.sid, true);
              }
            }
          }
        }
        res.json({ ok: true, muted: targetUid });
        return;
      }

      if (action === 'remove_participant') {
        const targetUid = String(body.targetUid || '').trim();
        if (!targetUid || targetUid === caller.uid) {
          res.status(400).json({ error: 'Valid targetUid (not yourself) is required.' });
          return;
        }
        await roomService.removeParticipant(roomName, targetUid);
        res.json({ ok: true, removed: targetUid });
        return;
      }

      if (action === 'end_meeting') {
        await deleteRoomSafe(cfg, roomName);
        const writes = await buildExpireAndStopRecordingWrites({
          meeting,
          meetingId,
          cfg,
          idToken: caller.idToken,
          nowIso,
          endedByUid: caller.uid,
          endedByName: caller.displayName,
        });
        await dbCommit(writes, caller.idToken);
        res.json({ ok: true, status: 'ended' });
        return;
      }

      res.status(400).json({ error: 'Unsupported room control action.' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to execute room control.';
      res.status(500).json({ error: msg });
    }
  });

  // 4b. Leave Meeting & Auto-Expire Link Immediately When Last Participant Leaves
  router.post('/leave', authMiddleware, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const body = (req.body || {}) as { meetingId?: string; passiveDisconnect?: boolean };
    const meetingId = String(body.meetingId || '').trim();
    const passiveDisconnect = Boolean(body.passiveDisconnect);
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(meetingId)) {
      res.status(400).json({ error: 'Valid meetingId is required.' });
      return;
    }

    try {
      const nowMs = nowMsFn();
      const nowIso = new Date(nowMs).toISOString();
      const [meeting, callerParticipant] = await Promise.all([
        dbGetDoc('connectMeetings', meetingId, caller.idToken),
        dbGetDoc('connectParticipants', `${meetingId}_${caller.uid}`, caller.idToken).catch(
          () => null
        ),
      ]);

      const cfg = getLiveKitConfig();
      const roomName = String(meeting?.roomName || meetingId);
      const preCheck = meeting ? await listRoomParticipantsSafe(cfg, roomName) : { reachable: false, participants: [] };
      const companionStillInRoom =
        preCheck.reachable &&
        preCheck.participants.some((p) => String(p.identity || '') === `${caller.uid}__allymember`);

      if (passiveDisconnect && companionStillInRoom) {
        const remainingUids = new Set<string>();
        for (const p of preCheck.participants) {
          const normalized = String(p.identity || '').replace(/__allymember$/, '');
          if (normalized) remainingUids.add(normalized);
        }
        res.json({
          ok: true,
          expired: false,
          companionStillActive: true,
          remainingParticipants: Math.max(1, remainingUids.size),
        });
        return;
      }

      // Mark caller disconnected immediately in connectParticipants so no ghost "1 live" lingers
      if (callerParticipant && callerParticipant.isConnected === true) {
        await dbCommit(
          [
            {
              type: 'patch',
              collection: 'connectParticipants',
              docId: `${meetingId}_${caller.uid}`,
              data: {
                isConnected: false,
                audioEnabled: false,
                videoEnabled: false,
                screenSharing: false,
                lastLeftAtIso: nowIso,
              },
              updateMask: [
                'isConnected',
                'audioEnabled',
                'videoEnabled',
                'screenSharing',
                'lastLeftAtIso',
                'updatedAt',
              ],
              serverTimestampFields: ['updatedAt'],
            },
          ],
          caller.idToken
        ).catch(() => undefined);
      }

      if (!meeting) {
        res.json({ ok: true, expired: false, remainingParticipants: 0 });
        return;
      }

      const currentStatus = String(meeting.status || 'scheduled');
      if (currentStatus === 'ended' || currentStatus === 'cancelled') {
        res.json({ ok: true, expired: true, alreadyEnded: true, remainingParticipants: 0 });
        return;
      }

      // Only auto-expire meetings that have actually gone live (never kill an unused scheduled invite link)
      if (currentStatus !== 'live' && !String(meeting.startedAtIso || '').trim()) {
        res.json({ ok: true, expired: false, remainingParticipants: 0 });
        return;
      }

      const roomCheck = preCheck;
      let remainingParticipants = 0;

      if (roomCheck.reachable) {
        const remainingUids = new Set<string>();
        for (const p of roomCheck.participants) {
          const normalized = String(p.identity || '').replace(/__allymember$/, '');
          if (normalized && normalized !== caller.uid) {
            remainingUids.add(normalized);
          }
        }
        remainingParticipants = remainingUids.size;
      } else if (!cfg.livekitReady) {
        try {
          const connectedDocs = await dbQuery(
            'connectParticipants',
            [
              { field: 'meetingId', op: 'EQUAL', value: meetingId },
              { field: 'isConnected', op: 'EQUAL', value: true },
            ],
            caller.idToken,
            100
          );
          const remainingUids = new Set<string>();
          for (const p of connectedDocs) {
            const uid = String(p.memberUid || '');
            if (
              uid &&
              uid !== caller.uid &&
              isConnectParticipantFresh(
                {
                  isConnected: Boolean(p.isConnected),
                  lastJoinedAtIso: String(p.lastJoinedAtIso || ''),
                  updatedAt: p.updatedAt,
                },
                nowMs
              )
            ) {
              remainingUids.add(uid);
            }
          }
          remainingParticipants = remainingUids.size;
        } catch {
          remainingParticipants = 0;
        }
      }

      if (remainingParticipants > 0) {
        res.json({ ok: true, expired: false, remainingParticipants });
        return;
      }

      // Last person has left: delete LiveKit room, stop any active recording, and expire meeting link immediately
      await deleteRoomSafe(cfg, roomName);
      const expireWrites = await buildExpireAndStopRecordingWrites({
        meeting,
        meetingId,
        cfg,
        idToken: caller.idToken,
        nowIso,
        endedByUid: caller.uid,
        endedByName: `${caller.displayName.slice(0, 64)} (Auto-expired)`,
      });
      await dbCommit(expireWrites, caller.idToken);

      res.json({ ok: true, expired: true, remainingParticipants: 0 });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to finalize meeting departure.';
      res.status(500).json({ error: msg });
    }
  });

  // 4c. Reconcile Stale "live" Rooms Against Actual LiveKit / Fresh Participant Presence
  router.post('/reconcile-live', authMiddleware, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const cfg = getLiveKitConfig();
    const nowMs = nowMsFn();
    const nowIso = new Date(nowMs).toISOString();
    const isChair = CHAIR_ADMIN_ROLES.has(caller.role);

    try {
      const liveMeetings = await dbQuery(
        'connectMeetings',
        [{ field: 'status', op: 'EQUAL', value: 'live' }],
        caller.idToken,
        50
      );
      const liveCounts: Record<string, number> = {};
      const expiredMeetingIds: string[] = [];

      for (const meeting of liveMeetings) {
        const meetingId = String(meeting.meetingId || meeting.id || '').trim();
        if (!meetingId) continue;
        const roomName = String(meeting.roomName || meetingId);

        const [roomCheck, connectedDocs] = await Promise.all([
          listRoomParticipantsSafe(cfg, roomName),
          dbQuery(
            'connectParticipants',
            [
              { field: 'meetingId', op: 'EQUAL', value: meetingId },
              { field: 'isConnected', op: 'EQUAL', value: true },
            ],
            caller.idToken,
            100
          ).catch(() => []),
        ]);

        let actualLiveCount = 0;
        if (roomCheck.reachable) {
          const liveHumanUids = new Set<string>();
          for (const p of roomCheck.participants) {
            const normalized = String(p.identity || '').replace(/__allymember$/, '');
            if (normalized) liveHumanUids.add(normalized);
          }
          actualLiveCount = liveHumanUids.size;
        } else if (!cfg.livekitReady) {
          const freshUids = new Set<string>();
          for (const p of connectedDocs) {
            if (
              isConnectParticipantFresh(
                {
                  isConnected: Boolean(p.isConnected),
                  lastJoinedAtIso: String(p.lastJoinedAtIso || ''),
                  updatedAt: p.updatedAt,
                },
                nowMs
              )
            ) {
              freshUids.add(String(p.memberUid || ''));
            }
          }
          actualLiveCount = freshUids.size;
        } else {
          // LiveKit configured and room does not exist -> 0 live participants
          actualLiveCount = 0;
        }

        const startedAtMs = Date.parse(String(meeting.startedAtIso || meeting.createdAtIso || ''));
        const pastGrace = !Number.isFinite(startedAtMs) || nowMs - startedAtMs > 45_000;

        if (actualLiveCount === 0 && pastGrace) {
          liveCounts[meetingId] = 0;
          expiredMeetingIds.push(meetingId);
          await deleteRoomSafe(cfg, roomName);
          const expireWrites = await buildExpireAndStopRecordingWrites({
            meeting,
            meetingId,
            cfg,
            idToken: caller.idToken,
            nowIso,
            endedByUid: caller.uid,
            endedByName: 'System (Empty room auto-expired)',
          });
          // Clean up stale participant flags (Chairperson can clean any; member can clean own)
          for (const p of connectedDocs) {
            const docId = String(p.id || `${meetingId}_${String(p.memberUid || '')}`);
            const pUid = String(p.memberUid || '');
            if (docId && (isChair || pUid === caller.uid)) {
              expireWrites.push({
                type: 'patch',
                collection: 'connectParticipants',
                docId,
                data: {
                  isConnected: false,
                  audioEnabled: false,
                  videoEnabled: false,
                  screenSharing: false,
                  lastLeftAtIso: nowIso,
                },
                updateMask: [
                  'isConnected',
                  'audioEnabled',
                  'videoEnabled',
                  'screenSharing',
                  'lastLeftAtIso',
                  'updatedAt',
                ],
                serverTimestampFields: ['updatedAt'],
              });
            }
          }
          await dbCommit(expireWrites, caller.idToken).catch(() => undefined);
        } else {
          liveCounts[meetingId] = actualLiveCount;
        }
      }

      res.json({ ok: true, liveCounts, expiredMeetingIds });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to reconcile live meetings.';
      res.status(500).json({ error: msg });
    }
  });

  // 5. Start Real LiveKit Egress Recording (Strictly Enforces All-Participant Consent First)
  router.post(
    '/recording/start',
    authMiddleware,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const meetingId = String((req.body || {}).meetingId || '').trim();
      if (!meetingId) {
        res.status(400).json({ error: 'meetingId is required.' });
        return;
      }

      const cfg = getLiveKitConfig();
      if (!cfg.livekitReady || !cfg.egressStorageReady) {
        res.status(503).json({
          error:
            'Cloud recording cannot start because LiveKit Egress storage credentials (CONNECT_RECORDING_BUCKET and HMAC/GCP credentials) are not configured on the backend.',
        });
        return;
      }

      try {
        const nowMs = nowMsFn();
        const meeting = await dbGetDoc('connectMeetings', meetingId, caller.idToken);
        if (!meeting) {
          res.status(404).json({ error: 'Meeting not found.' });
          return;
        }
        const isChair = CHAIR_ADMIN_ROLES.has(caller.role);
        const canSecRecord = caller.role === 'secretary' && meeting.secretaryCanRecord !== false;
        if (!isChair && !canSecRecord) {
          res.status(403).json({
            error: 'Only Chairperson, Admin, or an authorized Secretary can start meeting recording.',
          });
          return;
        }

        const joinGate = evaluateConnectMeetingJoinWindow({
          title: String(meeting.title || ''),
          description: String(meeting.description || ''),
          status: String(meeting.status || 'scheduled'),
          scheduledDate: String(meeting.scheduledDate || ''),
          startTime: String(meeting.startTime || ''),
          endedByName: String(meeting.endedByName || ''),
          nowMs,
        });
        if (!joinGate.allowed) {
          res.status(joinGate.reason === 'expired' ? 410 : 403).json({
            error: joinGate.message,
            expired: joinGate.reason === 'expired',
            beforeStart: joinGate.reason === 'before_start',
          });
          return;
        }

        if (String(meeting.status || '') !== 'live') {
          res.status(409).json({
            error: 'Recording can only start once the meeting is actively live with participants inside the room.',
          });
          return;
        }

        if (meeting.recordingActive && meeting.activeRecordingId) {
          res.status(409).json({ error: 'A recording is already active for this meeting.' });
          return;
        }

        const roomName = String(meeting.roomName || meetingId);
        const roomCheck = await listRoomParticipantsSafe(cfg, roomName);

        // Verify consent of all currently active participants
        const [activeParticipants, consentDocs] = await Promise.all([
          dbQuery(
            'connectParticipants',
            [
              { field: 'meetingId', op: 'EQUAL', value: meetingId },
              { field: 'isConnected', op: 'EQUAL', value: true },
            ],
            caller.idToken,
            100
          ),
          dbQuery(
            'connectConsents',
            [{ field: 'meetingId', op: 'EQUAL', value: meetingId }],
            caller.idToken,
            100
          ),
        ]);

        const freshConnected = activeParticipants.filter((p) =>
          isConnectParticipantFresh(
            {
              isConnected: Boolean(p.isConnected),
              lastJoinedAtIso: String(p.lastJoinedAtIso || ''),
              updatedAt: p.updatedAt,
            },
            nowMs
          )
        );
        const actualParticipantCount = roomCheck.reachable
          ? roomCheck.participants.length
          : freshConnected.length;
        if (actualParticipantCount === 0) {
          res.status(409).json({
            error: 'Recording cannot start when the meeting room is empty.',
          });
          return;
        }

        const consentMap = new Map<string, Record<string, unknown>>();
        for (const c of consentDocs) {
          consentMap.set(String(c.memberUid || ''), c);
        }

        const missingConsentNames: string[] = [];
        const participantUidsToCheck =
          freshConnected.length > 0
            ? freshConnected.map((p) => ({
                uid: String(p.memberUid || ''),
                name: String(p.memberName || 'Member'),
              }))
            : [{ uid: caller.uid, name: caller.displayName }];

        for (const p of participantUidsToCheck) {
          const c = consentMap.get(p.uid);
          if (!c || c.recordingConsent !== 'granted') {
            missingConsentNames.push(p.name);
          }
        }

        if (missingConsentNames.length > 0) {
          res.status(412).json({
            error: `Recording blocked: waiting for explicit recording consent from ${missingConsentNames.join(', ')}.`,
            missingConsentNames,
          });
          return;
        }

        const nowIso = new Date().toISOString();
        const safeTimestamp = nowIso.replace(/[:.]/g, '-');
        const recordingId = `rec_${crypto.randomBytes(8).toString('hex')}`;
        const storageKey = `connect-recordings/${meetingId}/${safeTimestamp}_${recordingId}.mp4`;

        const egressClient = new EgressClient(cfg.httpHost, cfg.apiKey, cfg.apiSecret);
        const fileOutput = new EncodedFileOutput({
          fileType: EncodedFileType.MP4,
          filepath: storageKey,
          output: cfg.gcpStorageReady
            ? {
                case: 'gcp',
                value: new GCPUpload({
                  bucket: cfg.recordingBucket,
                  credentials: cfg.recordingGcpCreds,
                }),
              }
            : {
                case: 's3',
                value: new S3Upload({
                  accessKey: cfg.recordingAccessKey,
                  secret: cfg.recordingSecretKey,
                  bucket: cfg.recordingBucket,
                  region: cfg.recordingRegion,
                  ...(cfg.recordingEndpoint ? { endpoint: cfg.recordingEndpoint } : {}),
                  forcePathStyle: Boolean(cfg.recordingEndpoint),
                }),
              },
        });

        const egressInfo = await egressClient.startRoomCompositeEgress(
          roomName,
          { file: fileOutput },
          { layout: 'grid' }
        );

        const consentedUids = participantUidsToCheck.map((p) => p.uid);
        const recordingDoc = {
          recordingId,
          meetingId,
          meetingTitle: String(meeting.title || 'Success Allies Meeting'),
          roomName,
          egressId: egressInfo.egressId,
          storageBucket: cfg.recordingBucket,
          storageKey,
          format: 'mp4',
          status: 'recording',
          durationSeconds: 0,
          fileSizeBytes: 0,
          startedByUid: caller.uid,
          startedByName: caller.displayName,
          startedAtIso: nowIso,
          endedAtIso: '',
          consentedMemberUids: consentedUids,
          deletedByUid: '',
          deletedAtIso: '',
          deleteReason: '',
        };

        await firestoreCommitWrite(
          [
            {
              type: 'create',
              collection: 'connectRecordings',
              docId: recordingId,
              data: recordingDoc,
              serverTimestampFields: ['createdAt', 'updatedAt'],
            },
            {
              type: 'patch',
              collection: 'connectMeetings',
              docId: meetingId,
              data: {
                recordingActive: true,
                activeRecordingId: recordingId,
              },
              updateMask: ['recordingActive', 'activeRecordingId', 'updatedAt'],
              serverTimestampFields: ['updatedAt'],
            },
          ],
          caller.idToken
        );

        res.status(201).json({
          recording: { id: recordingId, ...recordingDoc },
          egressId: egressInfo.egressId,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to start Egress recording.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // 6. Stop Active Recording (Also triggered if any participant withdraws consent)
  router.post(
    '/recording/stop',
    requireApprovedMember,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const body = (req.body || {}) as { meetingId?: string; reason?: string };
      const meetingId = String(body.meetingId || '').trim();
      const reason = String(body.reason || 'stopped_by_host').slice(0, 140);
      if (!meetingId) {
        res.status(400).json({ error: 'meetingId is required.' });
        return;
      }

      try {
        const meeting = await firestoreGetDoc('connectMeetings', meetingId, caller.idToken);
        if (!meeting) {
          res.status(404).json({ error: 'Meeting not found.' });
          return;
        }
        const activeRecordingId = String(meeting.activeRecordingId || '');
        if (!activeRecordingId) {
          res.json({ ok: true, alreadyStopped: true });
          return;
        }

        const isChair = CHAIR_ADMIN_ROLES.has(caller.role);
        const canSecRecord = caller.role === 'secretary' && meeting.secretaryCanRecord !== false;
        const isConsentWithdrawal = reason === 'consent_withdrawn';
        if (!isChair && !canSecRecord) {
          if (!isConsentWithdrawal) {
            res.status(403).json({
              error: 'Only Chairperson, Admin, authorized Secretary, or a participant withdrawing consent can stop recording.',
            });
            return;
          }
          const myConsentDoc = await firestoreGetDoc(
            'connectConsents',
            `${meetingId}_${caller.uid}`,
            caller.idToken
          );
          if (!myConsentDoc || myConsentDoc.recordingConsent !== 'withdrawn') {
            res.status(403).json({
              error: 'Record your consent withdrawal in connectConsents before halting active recording.',
            });
            return;
          }
        }

        const recDoc = await firestoreGetDoc('connectRecordings', activeRecordingId, caller.idToken);
        const cfg = getLiveKitConfig();
        let fileSizeBytes = Number(recDoc?.fileSizeBytes || 0);
        let durationSeconds = Number(recDoc?.durationSeconds || 0);
        let finalStatus: 'completed' | 'failed' = 'completed';

        if (cfg.livekitReady && recDoc?.egressId) {
          try {
            const egressClient = new EgressClient(cfg.httpHost, cfg.apiKey, cfg.apiSecret);
            const info = await egressClient.stopEgress(String(recDoc.egressId));
            const fileRes = info.fileResults?.[0];
            if (fileRes) {
              fileSizeBytes = Number(fileRes.size || 0);
              durationSeconds = Math.round(Number(fileRes.duration || 0) / 1_000_000_000);
            }
          } catch (stopErr) {
            console.warn('[Connect Egress Stop]', stopErr);
            finalStatus = recDoc?.startedAtIso ? 'completed' : 'failed';
          }
        }

        const nowIso = new Date().toISOString();
        const prevCount = Number(meeting.recordingCount || 0);

        await firestoreCommitWrite(
          [
            {
              type: 'patch',
              collection: 'connectRecordings',
              docId: activeRecordingId,
              data: {
                status: finalStatus,
                endedAtIso: nowIso,
                fileSizeBytes,
                durationSeconds,
              },
              updateMask: [
                'status',
                'endedAtIso',
                'fileSizeBytes',
                'durationSeconds',
                'updatedAt',
              ],
              serverTimestampFields: ['updatedAt'],
            },
            {
              type: 'patch',
              collection: 'connectMeetings',
              docId: meetingId,
              data: {
                recordingActive: false,
                activeRecordingId: '',
                recordingCount: prevCount + 1,
              },
              updateMask: [
                'recordingActive',
                'activeRecordingId',
                'recordingCount',
                'updatedAt',
              ],
              serverTimestampFields: ['updatedAt'],
            },
          ],
          caller.idToken
        );

        res.json({
          ok: true,
          recordingId: activeRecordingId,
          status: finalStatus,
          reason,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to stop recording.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // 6b. Refresh Recording File Size & Egress Status From LiveKit Egress API
  router.post(
    '/recordings/:recordingId/sync',
    requireApprovedMember,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      if (!OFFICER_CREATOR_ROLES.has(caller.role)) {
        res.status(403).json({ error: 'Only Chairperson, Secretary, or Admin can sync recording metadata.' });
        return;
      }
      const recordingId = String(req.params.recordingId || '').trim();
      if (!recordingId) {
        res.status(400).json({ error: 'recordingId is required.' });
        return;
      }
      const cfg = getLiveKitConfig();
      if (!cfg.livekitReady) {
        res.status(503).json({ error: 'LiveKit credentials are not configured on the backend.' });
        return;
      }

      try {
        const recDoc = await firestoreGetDoc('connectRecordings', recordingId, caller.idToken);
        if (!recDoc || !recDoc.egressId) {
          res.status(404).json({ error: 'Recording or Egress ID not found.' });
          return;
        }
        const egressClient = new EgressClient(cfg.httpHost, cfg.apiKey, cfg.apiSecret);
        const list = await egressClient.listEgress({ egressId: String(recDoc.egressId) });
        const info = list[0];
        if (!info) {
          res.json({ ok: true, status: recDoc.status });
          return;
        }
        const fileRes = info.fileResults?.[0];
        const fileSizeBytes = fileRes ? Number(fileRes.size || 0) : Number(recDoc.fileSizeBytes || 0);
        const durationSeconds = fileRes
          ? Math.round(Number(fileRes.duration || 0) / 1_000_000_000)
          : Number(recDoc.durationSeconds || 0);
        // EgressStatus: 0=STARTING, 1=ACTIVE, 2=ENDING, 3=COMPLETE, 4=FAILED, 5=ABORTED, 6=LIMIT_REACHED
        const statusCode = Number(info.status ?? 1);
        const mappedStatus =
          statusCode === 3
            ? 'completed'
            : statusCode === 4 || statusCode === 5
              ? 'failed'
              : 'recording';

        await firestoreCommitWrite(
          [
            {
              type: 'patch',
              collection: 'connectRecordings',
              docId: recordingId,
              data: {
                status: mappedStatus,
                fileSizeBytes,
                durationSeconds,
                endedAtIso:
                  mappedStatus === 'completed' || mappedStatus === 'failed'
                    ? String(recDoc.endedAtIso || new Date().toISOString())
                    : String(recDoc.endedAtIso || ''),
              },
              updateMask: [
                'status',
                'fileSizeBytes',
                'durationSeconds',
                'endedAtIso',
                'updatedAt',
              ],
              serverTimestampFields: ['updatedAt'],
            },
          ],
          caller.idToken
        );

        res.json({ ok: true, status: mappedStatus, fileSizeBytes, durationSeconds });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to sync recording metadata.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // 7. Short-Lived Signed Recording Playback / Download URL
  router.post(
    '/recordings/:recordingId/playback-url',
    requireApprovedMember,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const recordingId = String(req.params.recordingId || '').trim();
      const download = Boolean((req.body || {}).download);
      if (!recordingId) {
        res.status(400).json({ error: 'recordingId is required.' });
        return;
      }

      const cfg = getLiveKitConfig();
      if (!cfg.s3StorageReady) {
        res.status(503).json({
          error:
            'Signed recording URLs require S3/GCS HMAC storage keys (CONNECT_RECORDING_ACCESS_KEY and CONNECT_RECORDING_SECRET_KEY) on the backend.',
        });
        return;
      }

      try {
        const recDoc = await firestoreGetDoc('connectRecordings', recordingId, caller.idToken);
        if (!recDoc) {
          res.status(404).json({ error: 'Recording not found.' });
          return;
        }
        if (recDoc.status === 'deleted') {
          res.status(410).json({ error: 'This recording has been deleted by leadership.' });
          return;
        }
        const storageKey = String(recDoc.storageKey || '');
        if (!storageKey) {
          res.status(404).json({ error: 'Recording media file path is not available yet.' });
          return;
        }

        const safeFileName = `${String(recDoc.meetingTitle || 'meeting').replace(/[^a-zA-Z0-9_-]+/g, '_')}.mp4`;
        const signedUrl = createPresignedS3GetUrl({
          bucket: String(recDoc.storageBucket || cfg.recordingBucket),
          key: storageKey,
          region: cfg.recordingRegion,
          endpoint: cfg.recordingEndpoint,
          accessKey: cfg.recordingAccessKey,
          secretKey: cfg.recordingSecretKey,
          expiresInSeconds: 600,
          responseContentDisposition: download
            ? `attachment; filename="${safeFileName}"`
            : undefined,
        });

        res.json({
          url: signedUrl,
          expiresInSeconds: 600,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to generate playback URL.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // 8. Authorized Recording Deletion (Chairperson / Admin Only)
  router.delete(
    '/recordings/:recordingId',
    requireApprovedMember,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      if (!CHAIR_ADMIN_ROLES.has(caller.role)) {
        res.status(403).json({
          error: 'Only the Chairperson or Portal Admin can delete meeting recordings.',
        });
        return;
      }

      const recordingId = String(req.params.recordingId || '').trim();
      const deleteReason = String((req.body || {}).reason || 'Deleted by Chairperson').slice(0, 200);
      if (!recordingId) {
        res.status(400).json({ error: 'recordingId is required.' });
        return;
      }

      try {
        const recDoc = await firestoreGetDoc('connectRecordings', recordingId, caller.idToken);
        if (!recDoc) {
          res.status(404).json({ error: 'Recording not found.' });
          return;
        }

        const cfg = getLiveKitConfig();
        let storageDeleted = false;
        if (cfg.s3StorageReady && recDoc.storageKey) {
          storageDeleted = await deleteS3Object({
            bucket: String(recDoc.storageBucket || cfg.recordingBucket),
            key: String(recDoc.storageKey),
            region: cfg.recordingRegion,
            endpoint: cfg.recordingEndpoint,
            accessKey: cfg.recordingAccessKey,
            secretKey: cfg.recordingSecretKey,
          });
        }

        const nowIso = new Date().toISOString();
        await firestoreCommitWrite(
          [
            {
              type: 'patch',
              collection: 'connectRecordings',
              docId: recordingId,
              data: {
                status: 'deleted',
                deletedByUid: caller.uid,
                deletedAtIso: nowIso,
                deleteReason,
                fileSizeBytes: 0,
              },
              updateMask: [
                'status',
                'deletedByUid',
                'deletedAtIso',
                'deleteReason',
                'fileSizeBytes',
                'updatedAt',
              ],
              serverTimestampFields: ['updatedAt'],
            },
          ],
          caller.idToken
        );

        res.json({ ok: true, recordingId, storageDeleted });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to delete recording.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // 9. SAVA Minutes Generation From Meeting Transcript (Secretary / Chairperson / Admin Only)
  router.post(
    '/sava-minutes',
    authMiddleware,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      if (!OFFICER_CREATOR_ROLES.has(caller.role)) {
        res.status(403).json({
          error: 'Only the Secretary, Chairperson, or Admin can submit meetings for SAVA minutes.',
        });
        return;
      }

      const apiKey = cleanEnv(process.env.GEMINI_API_KEY) || cleanEnv(process.env.API_KEY);

      const body = (req.body || {}) as {
        meetingId?: string;
        transcriptText?: string;
        aiConsentConfirmed?: boolean;
      };
      const meetingId = String(body.meetingId || '').trim();
      const transcriptText = String(body.transcriptText || '').trim();
      if (!meetingId || transcriptText.length < 20) {
        res.status(400).json({
          error: 'Meeting ID and at least 20 characters of meeting transcript text are required.',
        });
        return;
      }

      try {
        const [meeting, consents, attendanceDocs] = await Promise.all([
          dbGetDoc('connectMeetings', meetingId, caller.idToken),
          dbQuery(
            'connectConsents',
            [{ field: 'meetingId', op: 'EQUAL', value: meetingId }],
            caller.idToken,
            100
          ),
          dbQuery(
            'connectAttendance',
            [{ field: 'meetingId', op: 'EQUAL', value: meetingId }],
            caller.idToken,
            100
          ),
        ]);

        if (!meeting) {
          res.status(404).json({ error: 'Meeting not found.' });
          return;
        }

        const hasRecordedAiConsent = consents.some(
          (c) => c.aiTranscriptionConsent === 'granted'
        );
        const declinedAi = consents.some(
          (c) =>
            c.aiTranscriptionConsent === 'declined' ||
            c.aiTranscriptionConsent === 'withdrawn'
        );
        if (declinedAi || (!hasRecordedAiConsent && !body.aiConsentConfirmed)) {
          res.status(412).json({
            error:
              'Explicit AI/SAVA transcription consent is required before sending meeting content to SAVA.',
          });
          return;
        }

        const scheduledDate = String(meeting.scheduledDate || '').trim();
        const [
          approvedDirectoryDocs,
          chairAttendanceDocs,
          meetingResponseDocs,
          scheduledMeetingDocs,
          chatDocs,
          existingMinutesDocs,
        ] = await Promise.all([
          dbQuery(
            'directory',
            [{ field: 'status', op: 'EQUAL', value: 'approved' }],
            caller.idToken,
            200
          ).catch(() => []),
          scheduledDate
            ? dbQuery(
                'attendance',
                [{ field: 'weekDate', op: 'EQUAL', value: scheduledDate }],
                caller.idToken,
                200
              ).catch(() => [])
            : Promise.resolve([]),
          scheduledDate
            ? dbQuery(
                'meetingResponses',
                [{ field: 'meetingDate', op: 'EQUAL', value: scheduledDate }],
                caller.idToken,
                200
              ).catch(() => [])
            : Promise.resolve([]),
          dbQuery('meetings', [], caller.idToken, 100).catch(() => []),
          dbQuery(
            'connectChat',
            [{ field: 'meetingId', op: 'EQUAL', value: meetingId }],
            caller.idToken,
            200
          ).catch(() => []),
          dbQuery('minutes', [], caller.idToken, 100).catch(() => []),
        ]);

        const dayAgenda = resolveConnectDayAgenda({
          scheduledDate,
          connectAgenda: String(meeting.agenda || ''),
          governanceMeetings: scheduledMeetingDocs.map((m) => ({
            date: String(m.date || ''),
            agenda: String(m.agenda || ''),
            title: String(m.title || ''),
          })),
        });
        const nextMeetingCode = generateNextMeetingCode(
          scheduledMeetingDocs.map((m) => ({ meetingNumber: String(m.meetingNumber || '') })),
          existingMinutesDocs.map((m) => ({ meetingNumber: String(m.meetingNumber || '') }))
        );
        const resolvedAgenda =
          dayAgenda.agendaText || String(meeting.title || 'None specified');

        const approvedMembers: DirectoryMember[] = approvedDirectoryDocs
          .map((d) => ({
            uid: String(d.uid || d.id || ''),
            displayName: String(d.displayName || 'Member'),
            mpesaName: String(d.mpesaName || ''),
            role: String(d.role || 'member') as DirectoryMember['role'],
            status: 'approved' as const,
            memberCode: String(d.memberCode || 'SA'),
            joinedDate: String(d.joinedDate || ''),
            excludeFromGroupCounts: d.excludeFromGroupCounts === true,
          }))
          .filter((m) => !isExcludedDuplicateMemberAccount(m));
        const chatMessagesForInsights = chatDocs
          .sort((a, b) => String(a.sentAtIso || '').localeCompare(String(b.sentAtIso || '')))
          .map((c) => ({
            senderName: String(c.senderName || ''),
            message: String(c.message || ''),
          }));
        const extractedInsights = extractMeetingInsightsFromTranscript(
          transcriptText,
          approvedMembers,
          chatMessagesForInsights
        );
        const chatLogSummary =
          chatMessagesForInsights.length > 0
            ? chatMessagesForInsights
                .slice(-60)
                .map((c) => `${c.senderName || 'Member'}: ${c.message}`)
                .join('\n')
            : 'No chat messages recorded.';
        const chairAttendance = chairAttendanceDocs.map((a) => ({
          weekDate: String(a.weekDate || scheduledDate),
          memberUid: String(a.memberUid || ''),
          memberName: String(a.memberName || ''),
          status: String(a.status || 'present') as AttendanceCheckInRecord['status'],
          chairDecision: a.chairDecision as AttendanceCheckInRecord['chairDecision'],
          notes: String(a.notes || ''),
        })) as AttendanceCheckInRecord[];
        const rsvpRecords = meetingResponseDocs.map((r) => ({
          meetingDate: String(r.meetingDate || scheduledDate),
          memberUid: String(r.memberUid || ''),
          responseStatus: String(r.responseStatus || '') as MeetingResponseRecord['responseStatus'],
          apologyReason: String(r.apologyReason || ''),
        })) as MeetingResponseRecord[];

        const connectPresentUids = new Set(
          attendanceDocs.map((a) => String(a.memberUid || '').trim()).filter(Boolean)
        );
        const connectPresentNormalizedNames = new Set(
          attendanceDocs
            .map((a) => String(a.memberName || '').trim().toLowerCase())
            .filter(Boolean)
        );
        const chairRoster = deriveAttendanceRosterForDate(
          scheduledDate,
          approvedMembers,
          chairAttendance,
          rsvpRecords
        );

        const connectAttendanceLines = attendanceDocs.map(
          (a) =>
            `- ${String(a.memberName || 'Member')} (${String(a.memberCode || 'SA')}): ${Math.max(1, Math.round(Number(a.totalDurationSeconds || 0) / 60))} min in Connect room`
        );
        const presentDisplaySet = new Set<string>(chairRoster.presentNames);
        for (const a of attendanceDocs) {
          const name = String(a.memberName || '').trim();
          if (
            name &&
            !chairRoster.presentUids.includes(String(a.memberUid || '')) &&
            !chairRoster.presentNames.some((n) => n.toLowerCase().startsWith(name.toLowerCase()))
          ) {
            presentDisplaySet.add(name);
          }
        }
        const mergedPresentNames = Array.from(presentDisplaySet);
        const memberByNameLower = new Map(
          approvedMembers.map((m) => [m.displayName.trim().toLowerCase(), m])
        );
        const registeredDirectoryBlock =
          approvedMembers.length > 0
            ? approvedMembers
                .map((m) => `- ${m.memberCode || 'SA'}: ${m.displayName} (${m.role})`)
                .join('\n')
            : 'No directory members loaded.';

        const wasPresentAnywhere = (uid: string, name: string) =>
          connectPresentUids.has(uid) ||
          connectPresentNormalizedNames.has(name.trim().toLowerCase()) ||
          chairRoster.presentUids.includes(uid);

        const effectiveAbsentWithApology: string[] = [];
        const effectiveAbsentWithoutApology: string[] = [];
        const chairByUid = new Map(chairAttendance.map((c) => [c.memberUid, c]));
        const rsvpByUid = new Map(rsvpRecords.map((r) => [r.memberUid, r]));
        for (const member of approvedMembers) {
          if (wasPresentAnywhere(member.uid, member.displayName)) continue;
          const cRec = chairByUid.get(member.uid);
          const rRec = rsvpByUid.get(member.uid);
          if (cRec?.status === 'absent_apology' || rRec?.responseStatus === 'apology') {
            const reason = cRec?.notes || rRec?.apologyReason || 'Apology recorded';
            effectiveAbsentWithApology.push(`${member.displayName} (${reason})`);
          } else {
            effectiveAbsentWithoutApology.push(member.displayName);
          }
        }

        const attendanceLines =
          mergedPresentNames.length > 0
            ? [
                ...mergedPresentNames.map((n) => {
                  const rec = memberByNameLower.get(n.trim().toLowerCase());
                  return rec?.memberCode ? `- ${n} (Member Code: ${rec.memberCode})` : `- ${n}`;
                }),
                ...(connectAttendanceLines.length > 0
                  ? ['', 'Connect Room Durations:', ...connectAttendanceLines]
                  : []),
              ].join('\n')
            : 'No verified participant attendance logs recorded yet.';

        const apologiesBlock =
          effectiveAbsentWithApology.length > 0
            ? effectiveAbsentWithApology.map((n) => `- ${n}`).join('\n')
            : 'None recorded';
        const absentWithoutApologyBlock =
          effectiveAbsentWithoutApology.length > 0
            ? effectiveAbsentWithoutApology.map((n) => `- ${n}`).join('\n')
            : 'None';

        const prompt = [
          'You are SAVA (Success Allies Visual Assistant) assisting the Group Secretary of Success Allies Group.',
          'CRITICAL INTEGRITY RULES:',
          '1. NEVER invent attendance names, member codes, prayer leaders, financial figures, contributions, loan approvals, penalties, or decisions that are NOT explicitly stated in the verified transcript, chat messages, scheduled agenda, or attendance/apology records below.',
          '2. Use the SCHEDULED DAY AGENDA verbatim as Section 3 (Agenda) in formattedMinutesText and clearly map which agenda points were covered or deferred in the transcript.',
          '3. For Attendance in formattedMinutesText, use MEMBERS PRESENT automatically from room/check-in attendance, and cross-check any non-attending members against the Chairperson dashboard attendance & apologies lists below (distinguishing "Absent with Apology" vs "Absent Without Apology").',
          '4. Identify speaking members accurately by full name and member code (e.g., SA001, SA002, SA003) using both transcript speaker tags ([SA003] Name:) and the REGISTERED MEMBER DIRECTORY below.',
          '5. Identify who led the OPENING PRAYER and who led the CLOSING PRAYER strictly from the transcript/chat. Leave empty string "" if not mentioned.',
          '6. Summarize notable member activities (who opened with prayer, presented, proposed, seconded, asked questions, or closed with prayer) strictly from the transcript/chat.',
          '7. Clearly separate CONFIRMED DECISIONS (explicitly agreed in the transcript) from SUGGESTED ACTION ITEMS / SECRETARY NOTES.',
          '8. LANGUAGE SUPPORT: Understand meetings spoken in English, Kiswahili, Kenyan Sheng, or mixed code-switching (e.g., "tuanze na maombi", "maombi ya kufunga", "na-second", "mchango", "pesa"). Write clear, accurate formal minutes preserving exact member names, member codes, and key quotes/intent.',
          '',
          `MEETING CODE: ${nextMeetingCode}`,
          `MEETING TITLE: ${String(meeting.title || '')}`,
          `DATE: ${scheduledDate} at ${String(meeting.startTime || '')} EAT`,
          `AGENDA SOURCE: ${dayAgenda.sourceLabel || 'Scheduled Meeting Agenda'}`,
          `DESCRIPTION: ${String(meeting.description || 'None')}`,
          `SCHEDULED DAY AGENDA:\n${resolvedAgenda}`,
          '',
          `REGISTERED MEMBER DIRECTORY:\n${registeredDirectoryBlock}`,
          '',
          `MEMBERS PRESENT (${mergedPresentNames.length}):\n${attendanceLines}`,
          '',
          `ABSENT WITH APOLOGY (PER CHAIRPERSON DASHBOARD / RSVP) (${effectiveAbsentWithApology.length}):\n${apologiesBlock}`,
          '',
          `ABSENT WITHOUT APOLOGY (PER CHAIRPERSON DASHBOARD / NO CHECK-IN OR APOLOGY) (${effectiveAbsentWithoutApology.length}):\n${absentWithoutApologyBlock}`,
          '',
          `PRE-DETECTED PRAYER LEADERS & ACTIVITIES:\nOpening: ${extractedInsights.openingPrayerBy || 'Not detected'}\nClosing: ${extractedInsights.closingPrayerBy || 'Not detected'}\nDetected Member Turns:\n${extractedInsights.memberActivities.slice(0, 10).map((a) => `- ${a}`).join('\n') || '- None detected'}`,
          '',
          `MEETING CHAT LOG:\n${chatLogSummary.slice(0, 4000)}`,
          '',
          `MEETING TRANSCRIPT:\n${transcriptText.slice(0, 24000)}`,
        ].join('\n');

        const deterministicDraft = () =>
          buildDeterministicSavaMinutesDraft({
            meetingTitle: String(meeting.title || 'Success Allies Meeting'),
            scheduledDate,
            startTimeEat: String(meeting.startTime || '21:10'),
            description: String(meeting.description || ''),
            resolvedAgenda,
            meetingCode: nextMeetingCode,
            transcriptText,
            chatMessages: chatMessagesForInsights,
            presentNames: mergedPresentNames,
            absentWithApology: effectiveAbsentWithApology,
            absentWithoutApology: effectiveAbsentWithoutApology,
            approvedMembers,
            authoredByName: caller.displayName,
          });

        if (!apiKey) {
          res.json({
            model: 'sava_deterministic_fallback',
            fallbackUsed: true,
            fallbackReason: 'GEMINI_API_KEY is not configured on the server.',
            draft: deterministicDraft(),
          });
          return;
        }

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });

        // Free-tier Gemini models via Interactions API (Spark-compatible zero-cost setup)
        const models = ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen'] as const;
        let rawText = '';
        let activeModel: string = models[0];
        let lastError: unknown = null;

        const minutesResponseSchema = {
          type: 'object',
          properties: {
            meetingSummary: { type: 'string' },
            agendaItemsCovered: { type: 'string' },
            confirmedDecisions: { type: 'string' },
            suggestedActions: { type: 'string' },
            aobAndClosing: { type: 'string' },
            openingPrayerBy: { type: 'string' },
            closingPrayerBy: { type: 'string' },
            memberActivities: {
              type: 'array',
              items: { type: 'string' },
            },
            formattedMinutesText: { type: 'string' },
          },
          required: [
            'meetingSummary',
            'agendaItemsCovered',
            'confirmedDecisions',
            'suggestedActions',
            'aobAndClosing',
            'openingPrayerBy',
            'closingPrayerBy',
            'memberActivities',
            'formattedMinutesText',
          ],
        };

        for (const model of models) {
          activeModel = model;
          try {
            const interaction = await ai.interactions.create({
              model,
              input: prompt,
              system_instruction:
                'You are SAVA (Success Allies Visual Assistant) for Success Allies Group. Understand English, Kiswahili, and current Kenyan Sheng transcripts accurately. Draft structured, accurate group minutes strictly grounded in the meeting transcript, room chat, day agenda, and attendance records. Identify speakers by member code (SA001, SA002, SA003) and full name, extract opening/closing prayer leaders and member points if stated, and return valid JSON.',
              store: false,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: minutesResponseSchema,
              },
            });
            const text = interaction.output_text?.trim();
            if (text) {
              rawText = text;
              break;
            }
          } catch (err) {
            lastError = err;
          }
        }

        if (!rawText) {
          const reason =
            lastError instanceof Error
              ? `Gemini AI unavailable (${lastError.message.slice(0, 120)}).`
              : 'Gemini AI did not return a response.';
          res.json({
            model: 'sava_deterministic_fallback',
            fallbackUsed: true,
            fallbackReason: reason,
            draft: deterministicDraft(),
          });
          return;
        }

        const parsed = JSON.parse(rawText) as {
          meetingSummary?: string;
          agendaItemsCovered?: string;
          confirmedDecisions?: string;
          suggestedActions?: string;
          aobAndClosing?: string;
          openingPrayerBy?: string;
          closingPrayerBy?: string;
          memberActivities?: string[];
          formattedMinutesText?: string;
        };

        const resolvedOpeningPrayer = String(
          parsed.openingPrayerBy || extractedInsights.openingPrayerBy || ''
        ).trim().slice(0, 80);
        const resolvedClosingPrayer = String(
          parsed.closingPrayerBy || extractedInsights.closingPrayerBy || ''
        ).trim().slice(0, 80);
        const resolvedActivities =
          Array.isArray(parsed.memberActivities) && parsed.memberActivities.length > 0
            ? parsed.memberActivities.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 20)
            : extractedInsights.memberActivities;

        res.json({
          model: activeModel,
          fallbackUsed: false,
          draft: {
            meetingCode: nextMeetingCode,
            meetingSummary: String(parsed.meetingSummary || ''),
            agendaItemsCovered: String(parsed.agendaItemsCovered || resolvedAgenda),
            confirmedDecisions: String(parsed.confirmedDecisions || ''),
            suggestedActions: String(parsed.suggestedActions || ''),
            aobAndClosing: String(parsed.aobAndClosing || ''),
            openingPrayerBy: resolvedOpeningPrayer,
            closingPrayerBy: resolvedClosingPrayer,
            memberActivities: resolvedActivities,
            formattedMinutesText: String(parsed.formattedMinutesText || rawText),
            verifiedAttendeesCount: mergedPresentNames.length,
            resolvedAgenda,
            absentWithApologyCount: effectiveAbsentWithApology.length,
            absentWithoutApologyCount: effectiveAbsentWithoutApology.length,
          },
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to generate SAVA meeting minutes.';
        res.status(500).json({ error: msg });
      }
    }
  );

  return router;
}
