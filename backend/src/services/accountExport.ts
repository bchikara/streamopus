import mongoose from 'mongoose';
import { WITH_TRASHED } from '../models/trash';
import User from '../models/User';
import Session from '../models/Session';
import { Project, Recording } from '../models/Project';
import { logger } from '../utils/logger';
import { SECTIONS, type ExportCtx } from './accountExportSections';

/**
 * Everything an account holds, as one JSON file (GDPR access and portability),
 * written as it is read: one collection at a time from a database cursor, so
 * a large account never sits in memory. Files are listed with signed download
 * links that work for 7 days. Secrets are left out: the password hash,
 * sign-in tokens, stream keys (only their last four characters, as the app
 * shows them), watch-link nonces and review-link hashes.
 *
 * Limits: at most MAX_ROWS rows per collection and DEADLINE_MS overall; what
 * did not fit is named under `limits` at the end of the file (ask support).
 */

export const MAX_ROWS = 50_000;
export const DEADLINE_MS = 5 * 60_000;
const FLUSH_CHARS = 64 * 1024;

export type ExportSink = (chunk: string) => Promise<void> | void;

class Out {
  private buf = '';
  constructor(private readonly sink: ExportSink) {}
  async put(s: string): Promise<void> {
    this.buf += s;
    if (this.buf.length >= FLUSH_CHARS) await this.flush();
  }
  async flush(): Promise<void> {
    if (!this.buf) return;
    const chunk = this.buf;
    this.buf = '';
    await this.sink(chunk);
  }
}

function isIterable(v: unknown): v is AsyncIterable<unknown> {
  return typeof v === 'object' && v !== null && Symbol.asyncIterator in v && typeof (v as { then?: unknown }).then !== 'function';
}

/** Writes one section's rows as a JSON array; true when it stopped at MAX_ROWS. */
async function writeRows(out: Out, rows: AsyncIterable<unknown>): Promise<boolean> {
  let n = 0;
  await out.put('[');
  for await (const row of rows) {
    if (n >= MAX_ROWS) {
      const closable = rows as { close?: () => Promise<void> };
      if (typeof closable.close === 'function') await closable.close().catch(() => undefined);
      await out.put(']');
      return true;
    }
    await out.put(`${n ? ',' : ''}${JSON.stringify(row)}`);
    n++;
  }
  await out.put(']');
  return false;
}

async function contextOf(uid: mongoose.Types.ObjectId): Promise<ExportCtx> {
  // Shows and sessions in the Trash are still the person's data (agent-soft-delete).
  const projectIds = await Project.find({ userId: uid }).setOptions(WITH_TRASHED).distinct('_id') as mongoose.Types.ObjectId[];
  const recordings = await Recording.find({ projectId: { $in: projectIds } }).select('_id transcriptId').lean<Array<{ _id: mongoose.Types.ObjectId; transcriptId?: mongoose.Types.ObjectId }>>();
  const sessionIds = await Session.find({ userId: uid }).setOptions(WITH_TRASHED).distinct('_id') as mongoose.Types.ObjectId[];
  return {
    uid,
    projectIds,
    recordingIds: recordings.map((r) => r._id),
    transcriptIds: recordings.flatMap((r) => (r.transcriptId ? [r.transcriptId] : [])),
    sessionIds,
  };
}

/**
 * Streams the account's export to `sink`. Answers false (and writes nothing)
 * when there is no such account.
 */
export async function writeAccountExport(userId: string, sink: ExportSink, now = Date.now): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return false;
  const uid = new mongoose.Types.ObjectId(userId);
  const user = await User.findById(uid).lean();
  if (!user) return false;
  const { password: _p, emailVerificationToken: _e, passwordResetToken: _r, passwordResetExpires: _x, ...profile } = user as unknown as Record<string, unknown>;
  const started = now();
  const ctx = await contextOf(uid);
  const out = new Out(sink);
  const truncated: string[] = [];
  const skipped: string[] = [];

  await out.put(`{"exportedAt":${JSON.stringify(new Date(started).toISOString())}`);
  await out.put(`,"note":${JSON.stringify('Download links work for 7 days. Stream keys are not included; only their last four characters.')}`);
  await out.put(`,"profile":${JSON.stringify(profile)}`);
  for (const section of SECTIONS) {
    if (now() - started > DEADLINE_MS) { skipped.push(section.name); continue; }
    await out.put(`,${JSON.stringify(section.name)}:`);
    // A cursor or generator is not thenable, so awaiting it hands it back unchanged.
    const rows: unknown = await section.rows(ctx);
    if (isIterable(rows)) {
      if (await writeRows(out, rows)) truncated.push(section.name);
    } else {
      await out.put(JSON.stringify(rows ?? null));
    }
  }
  await out.put(`,"limits":${JSON.stringify({ maxRowsPerCollection: MAX_ROWS, truncated, skipped })}}`);
  await out.flush();
  if (truncated.length || skipped.length) logger.warn('Account export hit its limits', { userId, truncated, skipped });
  return true;
}
