import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { env } from '../config/env';
import { LmsPackage, type ILmsPackage } from '../models/LmsPackage';
import { enqueueLmsPackage } from '../queues/lmsPackageQueue';
import { getPresignedDownloadUrl } from '../services/r2Service';
import { filterOf, planGate, readRef, resolveRef, sourceOfPackage, type SourceRef } from '../services/lms/access';
import { createPackageRow, heldCount, listPackages, purgePackages, revokePackage, viewOf } from '../services/lms/store';
import { streamLink } from '../services/lms/stream';
import { cleanQuiz } from '../utils/scormPlayer';
import type { LmsSource } from '../services/lms/source';
import {
  cleanTitle, DEFAULT_PASS_PERCENT, DEFAULT_STREAM_DAYS, embedVerdict, exportVerdict, lmsStreamBase, MAX_PACKAGES_PER_SOURCE, readLmsOptions, sizeWarning, STREAM_DAYS, streamVerdict,
} from '../utils/lmsRules';
import { logger } from '../utils/logger';

/**
 * Export for LMS over REST (adv-scorm-lms; services/lms/). The source is an
 * edit's video export (`export`) or a webinar's replay (`webinar`, its
 * session id). Anything the caller cannot reach answers 404. Zips download
 * through a 10-minute signed link; storage keys never leave the server. The
 * stream route is public and answers only 302 or 404.
 */

const LINK_SEC = 600;
const userIdOf = (req: Request) => String(req.user?.userId);
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };
const fail = (res: Response, what: string, message: string) => (e: unknown) => { logger.error(what, e as Error); res.status(500).json({ success: false, message }); };
const maxBytes = () => env.LMS_PACKAGE_MAX_MB * 1024 * 1024;

async function sourceFor(req: Request, res: Response, ref: SourceRef | null, action: 'view' | 'edit'): Promise<LmsSource | null> {
  if (!ref) { res.status(400).json({ success: false, message: 'Say which export or webinar.' }); return null; }
  const found = await resolveRef(ref, userIdOf(req), action);
  if (!found.ok) { res.status(found.status).json({ success: false, message: found.message }); return null; }
  return found.source;
}

/** GET /api/lms/options?export=|webinar=: what can be made from this video, and why not. */
export const getLmsOptions = async (req: Request, res: Response): Promise<void> => {
  try {
    const source = await sourceFor(req, res, readRef(req.query), 'view');
    if (!source) return;
    const gate = exportVerdict(source.privacy);
    const embedded = embedVerdict(source.video.sizeBytes, maxBytes());
    res.json({
      success: true, title: source.title, sizeBytes: source.video.sizeBytes, durationSec: source.video.durationSec,
      chapters: source.chapters.length, captions: Boolean(source.captions), quizQuestions: cleanQuiz(source.quiz).length,
      plan: await planGate(source), blocked: gate.ok ? null : gate.why,
      embedded: { ...embedded, warning: sizeWarning(source.video.sizeBytes) }, streamed: streamVerdict(source.privacy),
      defaults: { version: 'scorm12', mode: embedded.ok ? 'embedded' : 'streamed', passPercent: DEFAULT_PASS_PERCENT, streamDays: DEFAULT_STREAM_DAYS },
      streamDays: STREAM_DAYS,
    });
  } catch (e) { fail(res, 'getLmsOptions failed', 'Could not load the LMS options')(e); }
};

/** The refusal for this request, sent; true when one was sent. */
async function refused(res: Response, source: LmsSource, mode: 'embedded' | 'streamed'): Promise<boolean> {
  const plan = await planGate(source);
  if (!plan.ok) { res.status(403).json({ success: false, code: 'plan', message: plan.why }); return true; }
  const gate = exportVerdict(source.privacy);
  if (!gate.ok) { res.status(403).json({ success: false, code: 'approval-required', message: gate.why }); return true; }
  const v = mode === 'streamed' ? streamVerdict(source.privacy) : embedVerdict(source.video.sizeBytes, maxBytes());
  if (!v.ok) { res.status(mode === 'streamed' ? 409 : 413).json({ success: false, code: mode === 'streamed' ? 'private' : 'too-large', message: v.why }); return true; }
  return false;
}

/** POST /api/lms/packages {export|webinar, version, mode, passPercent, streamDays, quiz, title?}: starts a package (202). */
export const createLmsPackage = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const ref = readRef(body);
    const options = readLmsOptions(body);
    if (typeof options === 'string') { res.status(400).json({ success: false, message: options }); return; }
    const source = await sourceFor(req, res, ref, 'edit');
    if (!source || !ref) return;
    if (await refused(res, source, options.mode)) return;
    if ((await heldCount(filterOf(ref))) >= MAX_PACKAGES_PER_SOURCE) { res.status(409).json({ success: false, code: 'too-many', message: `Delete an older package first: ${MAX_PACKAGES_PER_SOURCE} are kept per video.` }); return; }
    const quiz = options.quiz && cleanQuiz(source.quiz).length > 0;
    const base = lmsStreamBase(env.PUBLIC_API_URL, env.NODE_ENV === 'production', env.PORT);
    if (!base && options.mode === 'streamed') {
      logger.error('Streamed LMS package refused: PUBLIC_API_URL is not set');
      res.status(503).json({ success: false, code: 'not-set-up', message: 'Streaming from Cue is not available right now. Put the video inside the package instead.' });
      return;
    }
    const row = await createPackageRow(userIdOf(req), source, { ...options, quiz }, cleanTitle(body.title, source.title), base ?? '');
    await enqueueLmsPackage(String(row._id));
    res.status(202).json({ success: true, package: viewOf(row) });
  } catch (e) { fail(res, 'createLmsPackage failed', 'Could not start the package')(e); }
};

/** GET /api/lms/packages?export=|webinar=: this video's packages, newest first. */
export const listLmsPackages = async (req: Request, res: Response): Promise<void> => {
  try {
    const ref = readRef(req.query);
    if (!(await sourceFor(req, res, ref, 'view')) || !ref) return;
    res.json({ success: true, packages: await listPackages(filterOf(ref)) });
  } catch (e) { fail(res, 'listLmsPackages failed', 'Could not load the packages')(e); }
};

/** The package when the caller can still reach its video with `action`. */
async function packageFor(req: Request, action: 'view' | 'edit'): Promise<{ row: ILmsPackage; source: LmsSource } | null> {
  const id = String(req.params.id ?? '');
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  const row = await LmsPackage.findById(id);
  if (!row) return null;
  const found = await sourceOfPackage(row, userIdOf(req), action);
  return found.ok ? { row, source: found.source } : null;
}

/** GET /api/lms/packages/:id/download: a 10-minute link that saves the zip (`?redirect=1` answers with the redirect). */
export const downloadLmsPackage = async (req: Request, res: Response): Promise<void> => {
  try {
    const got = await packageFor(req, 'view');
    if (!got) { notFound(res); return; }
    const { row, source } = got;
    if (row.status !== 'ready' || !row.key) { res.status(409).json({ success: false, message: row.status === 'ready' ? 'This package has expired. Make a new one.' : 'This package is not ready yet.' }); return; }
    const gate = exportVerdict(source.privacy);
    if (!gate.ok) { res.status(403).json({ success: false, code: 'approval-required', message: gate.why }); return; }
    const url = await getPresignedDownloadUrl(row.key, LINK_SEC, row.fileName);
    if (req.query.redirect === '1') { res.redirect(302, url); return; }
    res.json({ success: true, url, name: row.fileName, sizeBytes: row.sizeBytes, expiresInSec: LINK_SEC });
  } catch (e) { fail(res, 'downloadLmsPackage failed', 'Could not get the download')(e); }
};

/** POST /api/lms/packages/:id/revoke: the streamed link stops working now. */
export const revokeLmsPackage = async (req: Request, res: Response): Promise<void> => {
  try {
    const got = await packageFor(req, 'edit');
    if (!got) { notFound(res); return; }
    if (got.row.mode !== 'streamed') { res.status(409).json({ success: false, message: 'This package has the video inside; there is no link to stop.' }); return; }
    await revokePackage(got.row._id as mongoose.Types.ObjectId);
    const row = await LmsPackage.findById(got.row._id);
    res.json({ success: true, package: row ? viewOf(row) : null });
  } catch (e) { fail(res, 'revokeLmsPackage failed', 'Could not stop the link')(e); }
};

/** DELETE /api/lms/packages/:id: the zip is deleted and a streamed link stops. */
export const deleteLmsPackage = async (req: Request, res: Response): Promise<void> => {
  try {
    const got = await packageFor(req, 'edit');
    if (!got) { notFound(res); return; }
    await purgePackages({ _id: got.row._id });
    res.json({ success: true });
  } catch (e) { fail(res, 'deleteLmsPackage failed', 'Could not delete the package')(e); }
};

/** GET /api/lms/stream/:token (public): 302 to a short signed link to the video, or 404. */
export const streamLmsVideo = async (req: Request, res: Response): Promise<void> => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const answer = await streamLink(req.params.token);
    if (!answer.ok) { res.status(404).type('text/plain').send('This course video is no longer available. Ask the course owner for a new package.'); return; }
    res.redirect(302, answer.url);
  } catch (e) {
    logger.error('streamLmsVideo failed', e as Error);
    res.status(500).type('text/plain').send('The video could not be loaded. Try again.');
  }
};
