import { api } from '@/lib/api';
import { FALLBACK_OPTIONS, toMoment, type DirectedMoment, type DirectOptions, type DirectRun } from './directView';

/** Directed clipping over REST (backend /api/clips/direct and /api/clips/selection). Words for the person, never error codes. */

type Reply = { success?: boolean; status?: number; message?: string } & Record<string, unknown>;
export type DirectResult<T> = { ok: true; value: T } | { ok: false; message: string };

function failed(r: Reply, fallback: string): { ok: false; message: string } {
  if (r.status === 0) return { ok: false, message: 'Cue could not be reached. Check your connection.' };
  if (r.status === 429) return { ok: false, message: r.message && r.message !== 'Request failed' ? r.message : 'That was a lot of searches at once. Try again in a minute.' };
  return { ok: false, message: r.message && r.message !== 'Request failed' ? r.message : fallback };
}

/** The form's limits and defaults, and whether AI search is on; the built-in defaults when the server does not answer. */
export async function getDirectOptions(recordingId: string): Promise<DirectOptions> {
  const r = (await api.get(`/api/clips/direct/options?recordingId=${encodeURIComponent(recordingId)}`)) as Reply;
  if (!r.success) return FALLBACK_OPTIONS;
  const ai = r.ai as DirectOptions['ai'] | undefined;
  const limits = r.limits as DirectOptions['limits'] | undefined;
  const defaults = r.defaults as DirectOptions['defaults'] | undefined;
  return {
    ai: ai?.state === 'not-set-up' ? { state: 'not-set-up', message: String(ai.message ?? '') } : { state: 'ready' },
    limits: limits ?? FALLBACK_OPTIONS.limits,
    defaults: defaults ?? FALLBACK_OPTIONS.defaults,
  };
}

export interface DirectAsk { recordingId: string; prompt: string; minSec: number; maxSec: number; count: number }

export async function findClips(ask: DirectAsk): Promise<DirectResult<{ run: DirectRun; clips: DirectedMoment[] }>> {
  const body = { recordingId: ask.recordingId, minSec: ask.minSec, maxSec: ask.maxSec, count: ask.count, ...(ask.prompt.trim() ? { prompt: ask.prompt.trim() } : {}) };
  const r = (await api.post('/api/clips/direct', body)) as Reply;
  const run = r.run as DirectRun | undefined;
  if (!r.success || !run?.id) return failed(r, 'Could not look for clips. Try again.');
  const clips = (Array.isArray(r.clips) ? r.clips : []).map(toMoment).filter((m): m is DirectedMoment => m !== null);
  return { ok: true, value: { run, clips } };
}

/** A clip from a stretch of the transcript; the server snaps it to word edges. */
export async function clipSelection(recordingId: string, startSec: number, endSec: number, title?: string): Promise<DirectResult<DirectedMoment>> {
  const r = (await api.post('/api/clips/selection', { recordingId, startSec, endSec, ...(title ? { title } : {}) })) as Reply;
  const clip = r.success ? toMoment(r.clip) : null;
  return clip ? { ok: true, value: clip } : failed(r, 'Could not make that clip. Try again.');
}
