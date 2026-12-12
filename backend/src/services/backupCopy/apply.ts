import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { Recording } from '../../models/Project';
import { backupExcluded } from '../../utils/recordSelection';
import { stampForSession } from '../takeSelection';
import User from '../../models/User';
import { R2FileManager } from '../r2Service';
import { probeSegment } from '../takeStitchService';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { backupCoverage, buildTimeline, decideFallback, timelineLength, wallToActive, type BackupPiece, type FallbackDecision, type LocalCopy, type Span } from './plan';
import { buildPatchArgs } from './patchArgs';
import type { RecordingBackupCopy } from '../../types/backupCopy';
import { ffArgs } from '../../utils/ffmpegInput';
import { probeColour } from '../media/colourTags';

/**
 * Using a person's backup copy (plan.ts): deciding from what is stored, then
 * rendering their file with the backup in the stretches they are missing.
 * Notes which people it was used for, so the Library can say so, and dates
 * the backup's deletion once their own recording fully arrived.
 */

const execFileAsync = promisify(execFile);
const FFMPEG_MAX_BUFFER = 64 * 1024 * 1024;

/**
 * The Recording's backup copy now (it changes while egress files are saved, so never a stale copy), without the
 * pieces of anyone whose camera or microphone the host left out at any time in the take (rec-selective-mixminus;
 * utils/recordSelection.ts backupExcluded): every use of the backup (hole fill, repair, whole take, settle) reads
 * it here, so it can never bring back what was left out.
 */
export async function readBackupCopy(recordingId: string): Promise<RecordingBackupCopy | null> {
  const doc = await Recording.findById(recordingId).select('backupCopy sessionId tempRecordingId').lean<{ backupCopy?: RecordingBackupCopy; sessionId?: unknown; tempRecordingId?: string }>();
  const copy = doc?.backupCopy ?? null;
  if (!copy) return copy;
  // The Recording's own session (services/takeSelection.ts). Fail closed: no session or no stamp = only the owner's pieces, or none.
  const s = doc?.sessionId ? await stampForSession(doc.sessionId, doc.tempRecordingId) : null;
  if (!s) return { ...copy, pieces: [] };
  if (!s.stamp) {
    logger.warn('Backup copy limited to the host: no selection stamp for this take', { recordingId });
    return { ...copy, pieces: copy.pieces.filter((p) => p.userId === s.ownerId) };
  }
  const excluded = backupExcluded(s.stamp);
  return excluded.size ? { ...copy, pieces: copy.pieces.filter((p) => !excluded.has(p.userId)) } : copy;
}

/** A person's saved backup files, placed on the take's wall clock. */
export function savedPieces(copy: RecordingBackupCopy | null, userId: string): Array<BackupPiece & { egressId: string }> {
  if (!copy) return [];
  return copy.pieces
    .filter((p) => p.userId === userId && p.status === 'saved' && !p.deleted && (p.durationSec ?? 0) > 0)
    .sort((a, b) => a.startMs - b.startMs)
    .map((p) => ({ key: p.key, egressId: p.egressId, wallStartSec: Math.max(0, (p.startMs - copy.takeStartMs) / 1000), durationSec: p.durationSec as number }));
}

/** Which stretches of this person come from the backup; none when they have no saved backup. */
export function decisionFor(copy: RecordingBackupCopy | null, userId: string, local: LocalCopy | null): FallbackDecision {
  const pieces = savedPieces(copy, userId);
  if (!copy || !pieces.length) return { kind: 'none' };
  const cuts = copy.cuts ?? [];
  // Egress stops a moment after the take does: anything past the take's end is not part of it.
  const end = copy.takeEndMs ? wallToActive((copy.takeEndMs - copy.takeStartMs) / 1000, cuts) : Infinity;
  const coverage = backupCoverage(pieces, cuts).map((s) => ({ fromSec: s.fromSec, toSec: Math.min(s.toSec, end) })).filter((s) => s.toSec > s.fromSec);
  return decideFallback(local, coverage);
}

export interface Rendered { outputPath: string; durationSec: number; size: number; mimeType: string; hasAudio: boolean; width?: number; height?: number; covered: Span[] }

/** The person's own stitched file, on the take's clock. */
export type LocalFile = LocalCopy & { path: string; frame: { width: number; height: number; fps?: number } | null; hasAudio: boolean };

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

/**
 * Renders the person's file: theirs where it is good, the backup in the
 * decision's stretches. `local.path` null renders from the backup alone.
 * The caller removes the output's folder (removeRendered).
 */
export async function renderWithBackup(
  copy: RecordingBackupCopy, userId: string, decision: Exclude<FallbackDecision, { kind: 'none' }>,
  local: LocalFile | null, soundOnly: boolean,
): Promise<Rendered> {
  const pieces = savedPieces(copy, userId);
  const backupPaths: string[] = [];
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-copy-'));
  try {
    for (const p of pieces) backupPaths.push(await R2FileManager.downloadFromR2(p.key));
    const probes = await Promise.all(backupPaths.map((p) => probeSegment(p)));
    const backupFrame = probes.find((p) => p.video)?.video;
    const frameOf = local ? local.frame : backupFrame ? { width: backupFrame.width, height: backupFrame.height } : null;
    // The person's own rate: their 60 fps take stays 60 where the 30 fps backup fills a hole.
    const fps = local?.frame?.fps;
    const frame = soundOnly || !frameOf ? null : { width: even(frameOf.width), height: even(frameOf.height), ...(fps ? { fps } : {}) };
    const timeline = buildTimeline(local, decision.stretches, pieces, copy.cuts ?? []);
    const colour = frame ? (local?.frame ? await probeColour(local.path) : undefined) ?? probes.find((p) => p.colour)?.colour : undefined;
    const outputPath = path.join(workDir, frame ? 'take.mp4' : 'take.m4a');
    const args = buildPatchArgs(timeline, {
      localPath: local?.path ?? null,
      backupPaths,
      has: { local: { video: Boolean(local?.frame), audio: Boolean(local?.hasAudio) }, backup: probes.map((p) => ({ video: Boolean(p.video), audio: Boolean(p.audio) })) },
      frame,
      ...(colour ? { colour } : {}),
    }, outputPath);
    await execFileAsync('ffmpeg', ffArgs('ffmpeg', args), { maxBuffer: FFMPEG_MAX_BUFFER });
    const out = await probeSegment(outputPath);
    const want = timelineLength(timeline);
    if (Math.abs(out.durationSec - want) > Math.max(1.5, want * 0.05)) throw new Error(`Backup render is ${out.durationSec.toFixed(1)}s, expected ${want.toFixed(1)}s`);
    const covered = [...(local?.covered ?? []), ...decision.stretches];
    return { outputPath, durationSec: out.durationSec, size: fs.statSync(outputPath).size, mimeType: frame ? 'video/mp4' : 'audio/mp4', hasAudio: true, ...(frame ? { width: frame.width, height: frame.height } : {}), covered };
  } catch (error) {
    fs.rmSync(workDir, { recursive: true, force: true });
    throw error;
  } finally {
    await Promise.all(backupPaths.map((p) => R2FileManager.deleteTempFile(p)));
  }
}

export function removeRendered(outputPath: string): void {
  fs.rmSync(path.dirname(outputPath), { recursive: true, force: true });
}

async function nameOf(userId: string): Promise<string> {
  const u = await User.findById(userId).select('name').lean<{ name?: string }>().catch(() => null);
  return u?.name || 'a guest';
}

/** Records (or clears) the Library note for this person; the latest decision replaces any earlier one. */
export async function noteBackupUse(recordingId: string, userId: string, decision: FallbackDecision): Promise<void> {
  await Recording.updateOne({ _id: recordingId, backupCopy: { $exists: true } }, { $pull: { 'backupCopy.used': { userId } } });
  if (decision.kind === 'none') return;
  const use = { userId, name: await nameOf(userId), whole: decision.kind === 'whole', stretches: decision.stretches };
  await Recording.updateOne({ _id: recordingId, backupCopy: { $exists: true } }, { $push: { 'backupCopy.used': use } });
  logger.info('Backup copy used', { recordingId, userId, whole: use.whole, stretches: use.stretches.length });
}

/** The person's own recording fully arrived: their backup files are deleted after REC_BACKUP_KEEP_DAYS (retention sweep). */
export async function scheduleBackupDeletion(recordingId: string, userId: string, now = Date.now()): Promise<void> {
  const deleteAfter = new Date(now + env.REC_BACKUP_KEEP_DAYS * 24 * 3600 * 1000);
  await Recording.updateOne(
    { _id: recordingId, 'backupCopy.pieces.userId': userId },
    { $set: { 'backupCopy.pieces.$[p].deleteAfter': deleteAfter } },
    { arrayFilters: [{ 'p.userId': userId, 'p.deleteAfter': { $exists: false } }] },
  );
}
