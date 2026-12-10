'use client';

import { apiOrigin as recordingApiOrigin } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import type { UploadLink } from '@/lib/upload/uploadLink';
import { cameraHeaders } from '@/lib/upload/multipartApi';
import type { StreamType } from '@/types/recording';

/**
 * Telling the server a take is over (POST /api/recordings/takes/:id/complete)
 * and waiting until it has put this person's tracks together (GET .../status).
 * Used by lib/recording/TakeRun.ts.
 *
 * A segment the server does not have yet (409) gets a grace period: an upload
 * from another tab or a crashed run may still be landing. Past the grace, the
 * missing segments are declared lost so the server assembles the rest with the
 * gap filled and reports it, instead of the person's whole stream failing.
 * Offline, the call waits for the network instead of using up tries.
 */

export type Outcome = { ok: boolean; error?: string };
export interface LostSegment { index: number; startMs: number; durationMs: number }
export type LostMap = Partial<Record<StreamType, LostSegment[]>>;
export interface TakeGap { stream: StreamType; index: number; fromSec: number; toSec: number }

const TAKE_ACCEPTED = new Set([200, 202]);
const TAKE_COMPLETE_ATTEMPTS = 3;
/** Requests with no answer while the browser says online (server down) before giving up; offline time is not counted. */
const NO_ANSWER_LIMIT = 40;
/** How long a 409 (a segment still landing) is waited out before the missing ones are declared lost. */
export const LATE_SEGMENT_GRACE_MS = 60_000;
const LATE_SEGMENT_POLL_MS = 3000;
const POLL_MS = 4000;
/** Assembly runs up to 3 attempts of 30 min each on the server; past this, stop waiting and say so. */
const POLL_LIMIT_MS = 100 * 60 * 1000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface DeclareInput {
  takeId: string;
  streams: Partial<Record<StreamType, number>>;
  lost: LostMap;
  name: string;
  startedAt: number;
  link: UploadLink;
  /** Timing of a segment of ours, for one the server says is missing. */
  describe: (stream: StreamType, index: number) => LostSegment;
  aborted: () => boolean;
}

async function post(input: DeclareInput): Promise<{ status: number; message?: string; missing?: Partial<Record<StreamType, number[]>> }> {
  const url = `${recordingApiOrigin()}/api/recordings/takes/${encodeURIComponent(input.takeId)}/complete`;
  const body = JSON.stringify({ streams: input.streams, lost: input.lost, name: input.name, startedAt: input.startedAt });
  const cam = cameraHeaders();
  const res = await fetch(url, { method: 'POST', credentials: cam['X-Camera-Key'] ? 'omit' : 'include', headers: { 'Content-Type': 'application/json', ...cam }, body });
  const payload = await res.json().catch(() => ({})) as { message?: string; missing?: Partial<Record<StreamType, number[]>> };
  return { status: res.status, message: payload.message, missing: payload.missing };
}

/** Folds the server's missing segments into `lost`. */
function withMissing(input: DeclareInput, missing: Partial<Record<StreamType, number[]>> | undefined): LostMap {
  const lost: LostMap = { ...input.lost };
  for (const [stream, indexes] of Object.entries(missing ?? {}) as [StreamType, number[]][]) {
    const known = new Set((lost[stream] ?? []).map((l) => l.index));
    lost[stream] = [...(lost[stream] ?? []), ...indexes.filter((i) => !known.has(i)).map((i) => input.describe(stream, i))];
  }
  return lost;
}

export async function declareTake(input: DeclareInput): Promise<Outcome> {
  let lastError = 'Could not reach the server';
  let failures = 0;
  let noAnswer = 0;
  const graceEnds = Date.now() + LATE_SEGMENT_GRACE_MS;
  let current = input;
  while (!input.aborted() && failures < TAKE_COMPLETE_ATTEMPTS) {
    try {
      const res = await post(current);
      input.link.reportSuccess();
      if (TAKE_ACCEPTED.has(res.status)) return { ok: true };
      lastError = res.message || `Server answered ${res.status}`;
      if (res.status === 409) {
        if (Date.now() < graceEnds) { await sleep(LATE_SEGMENT_POLL_MS); continue; }
        logger.warn('[TakeDeclare] segments still missing after the grace period; declaring them lost', { take: input.takeId, missing: res.missing });
        current = { ...current, lost: withMissing(current, res.missing) };
        failures++;
        continue;
      }
      // Other 4xx will not change on retry.
      if (res.status >= 400 && res.status < 500) break;
      failures++;
    } catch (err) {
      // No answer at all: wait for the network without using up tries.
      lastError = err instanceof Error ? err.message : String(err);
      input.link.reportFailure('network');
      const browserOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (browserOnline && ++noAnswer >= NO_ANSWER_LIMIT) break;
      await input.link.waitOnline();
    }
    await sleep(1500 * Math.max(1, failures));
  }
  logger.error('[TakeDeclare] take-complete failed', { recordingId: input.takeId, error: lastError });
  return { ok: false, error: lastError };
}

export interface AssemblyResult extends Outcome { gaps?: TakeGap[] }

/** 202 only means queued: wait until the server says this participant's tracks exist, or failed. */
export async function waitForAssembly(takeId: string, aborted: () => boolean): Promise<AssemblyResult> {
  const url = `${recordingApiOrigin()}/api/recordings/takes/${encodeURIComponent(takeId)}/status`;
  const deadline = Date.now() + POLL_LIMIT_MS;
  while (!aborted() && Date.now() < deadline) {
    try {
      const cam = cameraHeaders();
      const res = await fetch(url, { credentials: cam['X-Camera-Key'] ? 'omit' : 'include', headers: cam });
      if (res.status === 200) {
        const body = await res.json() as { status?: string; error?: string; gaps?: TakeGap[] };
        if (body.status === 'ready') return { ok: true, gaps: Array.isArray(body.gaps) ? body.gaps : [] };
        if (body.status === 'error') return { ok: false, error: body.error || 'The server could not put this take together' };
      }
    } catch (err) {
      logger.debug('[TakeDeclare] take status check failed, will retry', { err: String(err) });
    }
    await sleep(POLL_MS);
  }
  return { ok: false, error: 'The take is still being put together on the server. Check the Library in a few minutes.' };
}
