/**
 * "Make all" on a take's written drafts (tracker ux-bulk-quick-wins): a blog
 * post, a newsletter and the top quote cards in one go, one step after
 * another, each through the same endpoint as its single button (so the plan's
 * read-only state, the AI budget and the hourly limits are the server's, as
 * for one). Pure: no fetch, no React. Checked by __checks__/make-all.check.mjs.
 */

export type StepId = 'blog' | 'newsletter' | 'quotes';
export type StepState = 'waiting' | 'running' | 'done' | 'skipped' | 'failed';
export interface Step { id: StepId; label: string; state: StepState; note: string }

export const QUOTE_COUNT = 3;

export function initialSteps(): Step[] {
  return [
    { id: 'blog', label: 'Blog post', state: 'waiting', note: '' },
    { id: 'newsletter', label: 'Newsletter', state: 'waiting', note: '' },
    { id: 'quotes', label: `${QUOTE_COUNT} quote cards`, state: 'waiting', note: '' },
  ];
}

export type WriteReply = { ok: true } | { ok: false; code?: string; message?: string };

/** Mode for a written step: AI when it is set up, else the starter built from the transcript (no AI). */
export const writeMode = (available: boolean): 'ai' | 'starter' => (available ? 'ai' : 'starter');

/**
 * What a refused AI write does next: no AI here or the plan's AI budget is
 * used up -> build the starter instead (it costs no AI) and say why; a refusal
 * that would refuse every step (read-only plan, hourly limit, no connection)
 * stops the run; anything else fails this step only.
 */
export function afterRefusal(r: { code?: string; message?: string }, mode: 'ai' | 'starter'): { next: 'starter' | 'stop' | 'fail'; note: string } {
  if (mode === 'ai' && (r.code === 'ai-unavailable' || r.code === 'limit')) {
    return { next: 'starter', note: r.code === 'limit' ? 'AI writing limit reached: made a starter without AI.' : 'AI writing is not on: made a starter without AI.' };
  }
  if (r.code === 'read-only' || !r.code) return { next: 'stop', note: r.message || 'Could not write it. Try again.' };
  return { next: 'fail', note: r.message || 'Could not write it. Try again.' };
}

export interface Suggestion { startSec: number; endSec: number; score: number }

/**
 * The best quote lines not already on a card of this take (a line counts as
 * taken when a card starts within a second of it), best score first.
 */
export function pickQuotes<T extends Suggestion>(suggestions: ReadonlyArray<T>, cardStarts: ReadonlyArray<number>, n = QUOTE_COUNT): T[] {
  const free = suggestions.filter((s) => !cardStarts.some((c) => Math.abs(c - s.startSec) < 1));
  return [...free].sort((a, b) => b.score - a.score || a.startSec - b.startSec).slice(0, Math.max(0, n));
}

/** The line under the steps once they finish. */
export function summary(steps: ReadonlyArray<Step>): string {
  const done = steps.filter((s) => s.state === 'done').length;
  const failed = steps.filter((s) => s.state === 'failed').length;
  if (steps.some((s) => s.state === 'running' || s.state === 'waiting')) return '';
  if (!failed) return done ? 'All made. Download the pack, or open each one to check it.' : 'Nothing new to make: everything was already there.';
  return `${done} of ${steps.length} made. ${failed === 1 ? 'One step' : `${failed} steps`} did not work; see why above.`;
}
