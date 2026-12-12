import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { downloadFromR2To, safeExt } from './r2Service';
import type { TranscriptionJob, TranscriptionPart, TranscriptionSource } from '../types/jobs';

/**
 * The audio of one transcription job, kept for all of its attempts.
 *
 * The job names its audio in storage (`s3Key`). Each attempt asks for a local copy: the one an
 * earlier attempt left in the job's own folder, else a fresh download (an attempt on another worker,
 * or a folder that is gone). The folder is removed after the job's last attempt, never between
 * attempts (the queue does that). It lives in the machine's temp folder, TMPDIR, which in production
 * is the volume the local transcription service reads (ALLOWED_AUDIO_DIRS /work/tmp).
 *
 * Before 2026-12-11 the audio was downloaded when the job was queued, into the API's own temp folder,
 * and the job carried only that path: a worker on another machine never had it, and the hourly temp
 * sweep removed it between a timed-out attempt and its retry ("Audio file not found").
 */

export const WORK_PREFIX = 'cue-transcribe-job-';

export const newWorkId = (): string => randomUUID();

/** The job's folder for its audio copies. */
export function workDirOf(workId: string): string {
  return path.join(os.tmpdir(), `${WORK_PREFIX}${workId.replace(/[^\w-]/g, '')}`);
}

/** Paths this job needs while it is pending: its folder, or the files on this server it names. */
export function pathsOf(job: Pick<TranscriptionJob, 'workId' | 'audioPath' | 'parts'>): string[] {
  const out: string[] = [];
  if (job.workId) out.push(workDirOf(job.workId));
  if (job.audioPath) out.push(job.audioPath);
  for (const p of job.parts ?? []) if (p.audioPath) out.push(p.audioPath);
  return out;
}

type Fetch = (key: string, dest: string) => Promise<string>;

function nonEmpty(file: string): boolean {
  try { return fs.statSync(file).size > 0; } catch { return false; }
}

/** One source as a local file: a file on this server as is, else the job's copy (made when missing). */
async function localCopy(dir: string | null, index: number, src: TranscriptionSource, fetch: Fetch): Promise<string> {
  if (!src.s3Key) {
    if (src.audioPath && fs.existsSync(src.audioPath)) return src.audioPath;
    throw new Error(`Audio file not found: ${src.audioPath ?? '(none)'}`);
  }
  if (!dir) throw new Error('A transcription job with audio in storage needs a work id');
  const file = path.join(dir, `audio-${index}.${safeExt(src.s3Key, 'audio')}`);
  if (nonEmpty(file)) return file;
  return fetch(src.s3Key, file);
}

/** The local audio for this attempt: the job's own file and, for a take transcribed per person, each person's. */
export async function audioForAttempt(job: TranscriptionJob, fetch: Fetch = downloadFromR2To): Promise<{ audioPath: string; parts?: TranscriptionPart[] }> {
  const dir = job.workId ? workDirOf(job.workId) : null;
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    touchWork(job.workId);
  }
  if (job.parts && job.parts.length > 0) {
    const parts: TranscriptionPart[] = [];
    for (const [i, p] of job.parts.entries()) parts.push({ speaker: p.speaker, audioPath: await localCopy(dir, i, p, fetch) });
    return { audioPath: parts[0].audioPath, parts };
  }
  return { audioPath: await localCopy(dir, 0, job, fetch) };
}

/** Marks the job's folder as in use now, so a sweep on another stack sharing the temp folder leaves it. */
export function touchWork(workId: string | undefined): void {
  if (!workId) return;
  const now = new Date();
  try { fs.utimesSync(workDirOf(workId), now, now); } catch { /* the folder is made again by the next attempt */ }
}

/** Removes the job's folder: after its last attempt only. */
export function removeWork(workId: string | undefined): void {
  if (!workId) return;
  fs.rmSync(workDirOf(workId), { recursive: true, force: true });
}

/** A transcription source from a legacy embedded track's url: a storage key, or a file on this server. */
export function sourceOfUrl(url: string): TranscriptionSource {
  return /^(uploads|processed)\//.test(url) ? { s3Key: url } : { audioPath: path.join(process.cwd(), url) };
}
