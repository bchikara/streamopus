/**
 * Which multipart uploads can still be resumed, and which are stale.
 *
 * A file added in the Library (no session) may be picked up again for a week
 * after its last part arrived: the upload tray lists it as paused and the
 * browser re-sends only the missing parts once the same file is chosen again
 * (frontend lib/upload/resumePlan.ts). A studio take segment (it carries a
 * session) is re-sent from the recorder's own journal, so its upload is swept
 * after a day as before. Pure: no database, so it runs in a check.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long an added file's unfinished upload is kept for resuming, since its last activity. */
export const RESUME_DAYS = 7;
/** Take segments: from the upload's start, as before this module. */
export const TAKE_SEGMENT_STALE_MS = DAY_MS;

const OPEN = { $in: ['pending', 'uploading'] };

/** Mongo filter for uploads to abort: added files idle for RESUME_DAYS, take segments older than a day. */
export function staleUploadQuery(now: number): Record<string, unknown> {
  return {
    status: OPEN,
    $or: [
      { sessionId: null, updatedAt: { $lt: new Date(now - RESUME_DAYS * DAY_MS) } },
      { sessionId: { $ne: null }, createdAt: { $lt: new Date(now - TAKE_SEGMENT_STALE_MS) } },
    ],
  };
}

/**
 * Mongo filter for one person's resumable uploads: their own added files, unfinished, active within RESUME_DAYS.
 * Files a phone is sending with a "From your phone" link are that phone's (`phoneUploadId`), never the desktop tray's.
 */
export function openUploadQuery(userId: string, now: number, phoneUploadId?: string): Record<string, unknown> {
  return {
    userId,
    status: OPEN,
    sessionId: null,
    segmentIndex: null,
    phoneUploadId: phoneUploadId ?? null,
    updatedAt: { $gte: new Date(now - RESUME_DAYS * DAY_MS) },
  };
}

export interface OpenUploadDoc {
  uploadId: string;
  projectId: unknown;
  multitrack?: string | null;
  fileName: string;
  fileSize: number;
  fileType: string;
  mimeType: string;
  totalParts: number;
  partSize?: number | null;
  fingerprint?: string | null;
  completedParts: Array<{ partNumber: number; size: number }>;
  createdAt: Date;
  updatedAt: Date;
}

export interface ResumableUpload {
  uploadId: string;
  projectId: string;
  projectName: string;
  multitrack: string | null;
  fileName: string;
  fileSize: number;
  fileType: string;
  mimeType: string;
  totalParts: number;
  /** Bytes per part; older uploads without one were cut at 5 MB. */
  partSize: number;
  fingerprint: string | null;
  /** Parts R2 already holds (by the server's record), in order, without their ETags. */
  parts: Array<{ partNumber: number; size: number }>;
  uploadedBytes: number;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export const DEFAULT_PART_SIZE = 5 * 1024 * 1024;

/** What the browser needs to resume one upload. ETags stay on the server (finalize uses them). */
export function toResumable(doc: OpenUploadDoc, projectNames: Map<string, string>): ResumableUpload {
  const seen = new Set<number>();
  const parts = doc.completedParts
    .filter((p) => Number.isInteger(p.partNumber) && p.partNumber >= 1 && p.partNumber <= doc.totalParts && !seen.has(p.partNumber) && Boolean(seen.add(p.partNumber)))
    .map((p) => ({ partNumber: p.partNumber, size: Number(p.size) || 0 }))
    .sort((a, b) => a.partNumber - b.partNumber);
  const projectId = String(doc.projectId);
  return {
    uploadId: doc.uploadId,
    projectId,
    projectName: projectNames.get(projectId) ?? '',
    multitrack: doc.multitrack ?? null,
    fileName: doc.fileName,
    fileSize: doc.fileSize,
    fileType: doc.fileType,
    mimeType: doc.mimeType,
    totalParts: doc.totalParts,
    partSize: doc.partSize && doc.partSize > 0 ? doc.partSize : DEFAULT_PART_SIZE,
    fingerprint: doc.fingerprint ?? null,
    parts,
    uploadedBytes: parts.reduce((sum, p) => sum + p.size, 0),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    expiresAt: new Date(doc.updatedAt.getTime() + RESUME_DAYS * DAY_MS).toISOString(),
  };
}

/** A fingerprint as the browser sends it: "lm:<ms>;h:<64 hex>". Anything else is not stored. */
export function cleanFingerprint(v: unknown): string | undefined {
  return typeof v === 'string' && /^lm:\d{1,16};h:[0-9a-f]{64}$/.test(v) ? v : undefined;
}

/** Part size the browser chose: 5 MB (R2's minimum for all but the last part) to 512 MB, whole bytes. */
export function cleanPartSize(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isInteger(n) && n >= 5 * 1024 * 1024 && n <= 512 * 1024 * 1024 ? n : undefined;
}
