// Standalone check for which multipart uploads can be resumed and which are swept
// (services/multipartResume/resumable.ts). Pure: no database.
//
//   run (from backend/):  npx tsx src/services/multipartResume/__checks__/resumable-uploads.check.ts
//
// Asserts: added files are swept 7 days after their last activity, take
// segments a day after they started; the list is one person's added files only,
// active within 7 days; parts come back in order without duplicates or strays;
// fingerprints and part sizes are only kept when well formed.

import { cleanFingerprint, cleanPartSize, DEFAULT_PART_SIZE, openUploadQuery, RESUME_DAYS, staleUploadQuery, toResumable } from '../resumable';

let n = 0;
let fail = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 10, 24, 12);

type Branch = { sessionId: unknown; updatedAt?: { $lt: Date }; createdAt?: { $lt: Date } };
const stale = staleUploadQuery(now) as { status: { $in: string[] }; $or: Branch[] };
t('stale: only unfinished uploads', JSON.stringify(stale.status.$in) === JSON.stringify(['pending', 'uploading']));
const files = stale.$or.find((b) => b.sessionId === null);
const segments = stale.$or.find((b) => b.sessionId !== null);
t('stale: added files by last activity, 7 days', files?.updatedAt?.$lt.getTime() === now - 7 * DAY && RESUME_DAYS === 7);
t('stale: take segments by start, 1 day', segments?.createdAt?.$lt.getTime() === now - DAY);

const open = openUploadQuery('u1', now) as Record<string, unknown> & { updatedAt: { $gte: Date } };
t('open: by owner', open.userId === 'u1');
t('open: never studio segments', open.sessionId === null && open.segmentIndex === null);
t('open: active within 7 days', open.updatedAt.$gte.getTime() === now - 7 * DAY);
t('open: never a phone link\'s uploads in the desktop tray', open.phoneUploadId === null);
const phoneOpen = openUploadQuery('u1', now, 'link1') as Record<string, unknown>;
t('open: a phone sees only its own link\'s uploads', phoneOpen.phoneUploadId === 'link1' && phoneOpen.userId === 'u1');

const doc = {
  uploadId: 'up1', projectId: 'p1', fileName: 'a.mp4', fileSize: 12 * 1024 * 1024, fileType: 'video', mimeType: 'video/mp4', totalParts: 3,
  completedParts: [{ partNumber: 2, size: 5 }, { partNumber: 1, size: 7 }, { partNumber: 2, size: 9 }, { partNumber: 4, size: 1 }, { partNumber: 0, size: 1 }],
  createdAt: new Date(now - DAY), updatedAt: new Date(now - 2 * DAY),
};
const r = toResumable(doc, new Map([['p1', 'Show']]));
t('resumable: parts in order, no duplicates or strays', JSON.stringify(r.parts.map((p) => p.partNumber)) === '[1,2]', r.parts);
t('resumable: first copy of a duplicate kept', r.parts[1].size === 5);
t('resumable: bytes in', r.uploadedBytes === 12);
t('resumable: show name', r.projectName === 'Show');
t('resumable: older uploads cut at 5 MB', r.partSize === DEFAULT_PART_SIZE);
t('resumable: expires 7 days after last activity', r.expiresAt === new Date(now + 5 * DAY).toISOString());
t('resumable: no multitrack, no fingerprint', r.multitrack === null && r.fingerprint === null);

const fp = `lm:1700000000000;h:${'a'.repeat(64)}`;
t('fingerprint: well formed kept', cleanFingerprint(fp) === fp);
t('fingerprint: malformed dropped', cleanFingerprint('lm:x;h:zz') === undefined && cleanFingerprint(42) === undefined && cleanFingerprint(`${fp}$`) === undefined);
t('part size: 5 MB to 512 MB', cleanPartSize(5 * 1024 * 1024) === 5 * 1024 * 1024 && cleanPartSize(1024) === undefined && cleanPartSize(1e12) === undefined && cleanPartSize(5 * 1024 * 1024 + 0.5) === undefined);

process.stdout.write(`${n - fail} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
