import os from 'os';
import path from 'path';
import { mkdir, rm, unlink } from 'fs/promises';
import { randomUUID } from 'crypto';
import { ContentExport } from '../../models/ContentExport';
import { getFile, putFileStreamed, deleteObject } from '../r2Service';
import { ZipFileWriter } from '../../utils/zipWriter';
import { DEFAULT_PART_BYTES, expiresAt, planParts } from '../../utils/contentExportRules';
import { collect } from './collect';
import { manifestOf, readmeOf, type Plan } from './manifest';
import { planScopeOf } from './scope';
import { sendReadyEmail } from './notify';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import type { PlannedFile } from './types';

/**
 * Making one content export (queues/contentExportQueue.ts): claim the row,
 * list every file (collect.ts), split them into parts, write each part as a
 * zip on local disk one file at a time (utils/zipWriter.ts), store it under
 * uploads/content-exports/<id>/, remove the local copy, then mark the row
 * ready and email the person. Only one part and one file are on disk at
 * once. Files bigger than a part are not copied; they are offered as their
 * own links. A row that is no longer ours (cancelled, expired, retaken after
 * a stall) stops the build at the next file.
 */

const STALL_MS = 30 * 60_000;

/** Takes the row for this run; null when it is not waiting, or another run holds it and is alive. */
async function claim(id: string, now = new Date()): Promise<string | null> {
  const token = randomUUID();
  const row = await ContentExport.findOneAndUpdate(
    { _id: id, $or: [{ status: 'queued' }, { status: 'building', heartbeatAt: { $lt: new Date(now.getTime() - STALL_MS) } }] },
    { $set: { status: 'building', claim: token, heartbeatAt: now } }, { new: true },
  ).select('_id').lean();
  return row ? token : null;
}

async function stillOurs(id: string, token: string, done: number, total: number): Promise<boolean> {
  const r = await ContentExport.updateOne({ _id: id, claim: token, status: 'building' }, { $set: { heartbeatAt: new Date(), progress: { done, total } } });
  return r.matchedCount === 1;
}

const partBytes = (): number => Math.max(1024 * 1024, env.CONTENT_EXPORT_PART_MB * 1024 * 1024 || DEFAULT_PART_BYTES);

/** The plan: each file's part (0 = its own link), the parts and links in order. */
function planOf(files: PlannedFile[], missing: Plan['missing'], recordings: number, createdAt: Date): Plan {
  // Room for the manifest and read-me in every part: about 300 bytes a file listed, and 64 KB more.
  const reserve = files.length * 300 + 64 * 1024;
  const where = planParts(files, partBytes(), reserve);
  const totalParts = Math.max(1, ...where);
  let link = 0;
  const placed = files.map((f, i) => ({ file: f, part: where[i], link: where[i] === 0 ? ++link : 0 }));
  return { createdAt, placed, totalParts, missing, recordings };
}

async function writeFileInto(zip: ZipFileWriter, f: PlannedFile, dir: string): Promise<void> {
  if (f.source.kind === 'text') { await zip.addBuffer(f.path, await f.source.make()); return; }
  const local = path.join(dir, `f-${randomUUID()}`);
  try {
    await getFile(f.source.key, local);
    await zip.addFile(f.path, local);
  } finally {
    await unlink(local).catch(() => undefined);
  }
}

interface RunCtx { id: string; token: string; dir: string; plan: Plan; scopeLabel: string; done: number; total: number }

/** Writes and stores part `n`; false when the row stopped being ours. */
async function writePart(ctx: RunCtx, n: number, stored: Array<{ n: number; key: string; sizeBytes: number; files: number }>): Promise<boolean> {
  const local = path.join(ctx.dir, `part-${n}.zip`);
  const zip = await ZipFileWriter.create(local, ctx.plan.createdAt);
  try {
    await zip.addBuffer('README.txt', Buffer.from(readmeOf(ctx.plan, n, ctx.scopeLabel), 'utf8'));
    await zip.addBuffer('manifest.json', Buffer.from(JSON.stringify(manifestOf(ctx.plan, ctx.scopeLabel), null, 2), 'utf8'));
    const mine = ctx.plan.placed.filter((p) => p.part === n);
    for (const p of mine) {
      if (!(await stillOurs(ctx.id, ctx.token, ctx.done, ctx.total))) { await zip.abort(); return false; }
      await writeFileInto(zip, p.file, ctx.dir);
      ctx.done++;
    }
    const size = await zip.close();
    const key = `uploads/content-exports/${ctx.id}/part-${n}.zip`;
    await putFileStreamed(key, local, 'application/zip');
    stored.push({ n, key, sizeBytes: size, files: mine.length });
    return true;
  } catch (error) {
    await zip.abort();
    throw error;
  } finally {
    await unlink(local).catch(() => undefined);
  }
}

async function removeStored(keys: string[]): Promise<void> {
  for (const k of keys) await deleteObject(k).catch(() => false);
}

/** Runs one export to the end. Throws on a failure the job should retry; marks the row failed on the last try. */
export async function buildContentExport(id: string): Promise<'done' | 'skipped' | 'stopped'> {
  const token = await claim(id);
  if (!token) return 'skipped';
  const row = await ContentExport.findById(id).lean();
  if (!row) return 'skipped';
  const scope = await planScopeOf(String(row.userId), row.scope, row.workspaceId ? String(row.workspaceId) : null);
  if (!scope) { await ContentExport.updateOne({ _id: id, claim: token }, { $set: { status: 'failed', error: 'You no longer own this workspace, so it cannot be exported.' } }); return 'stopped'; }
  const { files, missing, recordings } = await collect(scope.plan);
  const plan = planOf(files, missing, recordings, row.createdAt);
  const dir = path.join(os.tmpdir(), 'cue-content-export', id);
  await mkdir(dir, { recursive: true });
  const ctx: RunCtx = { id, token, dir, plan, scopeLabel: scope.label, done: 0, total: plan.placed.filter((p) => p.part > 0).length };
  const stored: Array<{ n: number; key: string; sizeBytes: number; files: number }> = [];
  try {
    for (let n = 1; n <= plan.totalParts; n++) {
      if (!(await writePart(ctx, n, stored))) { await removeStored(stored.map((s) => s.key)); return 'stopped'; }
    }
  } catch (error) {
    await removeStored(stored.map((s) => s.key));
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
  return finish(ctx, stored);
}

async function finish(ctx: RunCtx, stored: Array<{ n: number; key: string; sizeBytes: number; files: number }>): Promise<'done' | 'stopped'> {
  const now = new Date();
  const links = ctx.plan.placed.filter((p) => p.link > 0 && p.file.source.kind === 'object')
    .map((p) => ({ n: p.link, key: (p.file.source as { key: string }).key, path: p.file.path, sizeBytes: p.file.sizeBytes }));
  const bytes = stored.reduce((s, p) => s + p.sizeBytes, 0) + links.reduce((s, l) => s + l.sizeBytes, 0);
  const done = await ContentExport.updateOne({ _id: ctx.id, claim: ctx.token, status: 'building' }, {
    $set: {
      status: 'ready', parts: stored, links, readyAt: now, expiresAt: expiresAt(now), progress: { done: ctx.done, total: ctx.total },
      totals: { files: ctx.plan.placed.length, bytes, recordings: ctx.plan.recordings, missing: ctx.plan.missing.length },
    },
    $unset: { claim: '', error: '' },
  });
  if (!done.matchedCount) { await removeStored(stored.map((s) => s.key)); return 'stopped'; }
  logger.info('Content export ready', { id: ctx.id, parts: stored.length, links: links.length, bytes });
  await sendReadyEmail(ctx.id).catch((e: Error) => logger.warn('Content export email failed', { id: ctx.id, error: e.message }));
  return 'done';
}
