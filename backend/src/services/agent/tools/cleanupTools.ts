import { clipText } from '../fence';
import { ask, isId, list, num, schema, str } from './http';
import { stepKey } from './writeTools';
import type { CatalogTool, ToolAnswer, ToolContext } from './types';

/**
 * Episode clean up (agent-job-episode-cleanup), through "Ask the editor"
 * only (services/editAssist/): the editor's own finders propose cuts for
 * filler words and long silences and a chapter list (proposals, nothing
 * changes); applying names proposals of that stored run, and the server
 * applies exactly those (POST /api/edits/:id/assist/:runId/apply, never a
 * whole-document PUT), keeping the edit as it was as a version first, so
 * Versions > Restore undoes it (tier 2). An export is tier 2 too: it makes a
 * file inside Cue and can be cancelled or deleted.
 */

const ASKS: Record<string, string> = {
  tighten: 'Tighten this: remove the filler words and long silences',
  fillers: 'Remove the filler words',
  silences: 'Cut the long silences',
  chapters: 'Add chapters',
};

/** The edit to work on: the one named, else the take's newest, else a new edit of the whole take. */
async function editOf(ctx: ToolContext, recordingId: unknown, editId: unknown): Promise<{ ok: true; id: string; made: boolean } | { ok: false; error: string }> {
  if (isId(editId)) return { ok: true, id: editId, made: false };
  if (!isId(recordingId)) return { ok: false, error: 'Give recording_id (from recordings_list) or edit_id.' };
  const r = await ask(ctx, 'GET', '/api/edits', { query: { recordingId } });
  if (!r.ok) return r;
  const newest = list(r.body.edits)[0];
  if (newest) return { ok: true, id: str(newest.id), made: false };
  const made = await ask(ctx, 'POST', '/api/edits', { body: { recordingId }, idempotencyKey: stepKey(ctx, 'edit-create') });
  if (!made.ok) return made;
  return { ok: true, id: str((made.body.edit as Record<string, unknown> | undefined)?.id), made: true };
}

const seconds = (ranges: Array<Record<string, unknown>>): number => Math.round(ranges.reduce((s, x) => s + Math.max(0, num(x.end) - num(x.start)), 0) * 10) / 10;

async function propose(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolAnswer> {
  const prompt = ASKS[str(input.ask)];
  if (!prompt) return { ok: false, error: 'ask must be tighten, fillers, silences or chapters.' };
  const edit = await editOf(ctx, input.recording_id, input.edit_id);
  if (!edit.ok) return edit;
  const r = await ask(ctx, 'POST', `/api/edits/${edit.id}/assist`, { body: { prompt }, idempotencyKey: stepKey(ctx, 'assist') });
  if (!r.ok) return r;
  const proposals = list(r.body.proposals);
  return {
    ok: true,
    data: {
      edit_id: edit.id, edit_made: edit.made, run_id: r.body.runId ?? null, source: str(r.body.source),
      proposals: proposals.map((p) => {
        const ranges = list(p.ranges);
        return { proposal_id: str(p.id), kind: str(p.kind), cuts: ranges.length, seconds_removed: seconds(ranges), chapters: list(p.chapters).length };
      }),
      ...(proposals.length ? {} : { note: 'Nothing to change for this ask.' }),
    },
    untrusted: { proposals: Object.fromEntries(proposals.map((p) => [str(p.id), { title: clipText(p.title, 120), why: clipText(p.why, 200), quote: clipText(p.quote, 200) }])), note: clipText(r.body.note, 200) },
  };
}

const cleanupPropose: CatalogTool = {
  name: 'edit_cleanup_propose',
  description: 'Ask the editor for clean-up proposals on a recording\'s edit: `ask` "tighten" (filler words and long silences), "fillers", "silences" or "chapters". Nothing changes yet. Give edit_id, or "" with recording_id to use the take\'s newest edit (one is made when there is none). Returns edit_id, run_id and proposals (proposal_id, kind, how much each cuts) for edit_apply_proposals.',
  tier: 2, minRole: 'edit', writes: true,
  input: schema({ recording_id: { type: 'string', description: 'From recordings_list, or "" when edit_id is given.' }, edit_id: { type: 'string', description: 'Or "".' }, ask: { type: 'string', enum: Object.keys(ASKS) } }),
  routes: [{ method: 'GET', path: '/api/edits' }, { method: 'POST', path: '/api/edits' }, { method: 'POST', path: '/api/edits/:id/assist' }],
  run: propose,
};

const applyProposals: CatalogTool = {
  name: 'edit_apply_proposals',
  description: 'Apply proposals from edit_cleanup_propose to the edit (cuts to the edit, chapters to the take). Cue keeps the edit as it was as a version first, so the person can undo it from Versions. Only proposal_ids of that run_id.',
  tier: 2, minRole: 'edit', writes: true,
  input: schema({ edit_id: { type: 'string' }, run_id: { type: 'string' }, proposal_ids: { type: 'array', items: { type: 'string' } } }),
  routes: [{ method: 'POST', path: '/api/edits/:id/assist/:runId/apply' }],
  async run(ctx, input) {
    if (!isId(input.edit_id) || !isId(input.run_id)) return { ok: false, error: 'edit_id and run_id must come from edit_cleanup_propose.' };
    const ids = (Array.isArray(input.proposal_ids) ? input.proposal_ids : []).map(String).slice(0, 20);
    if (!ids.length) return { ok: false, error: 'Name at least one proposal_id.' };
    const r = await ask(ctx, 'POST', `/api/edits/${input.edit_id}/assist/${input.run_id}/apply`, { body: { ids }, idempotencyKey: stepKey(ctx, 'apply') });
    if (!r.ok) return r;
    return {
      ok: true,
      data: {
        applied: r.body.applied ?? [], skipped: r.body.skipped ?? [], seconds_removed: num(r.body.secondsRemoved), chapters_set: num(r.body.chapters),
        undo: r.body.versionId ? 'The edit as it was is kept as the version "Before Ask Cue clean up"; tell the person they can restore it from Versions.' : null,
      },
    };
  },
};

const FORMATS = ['mp4', 'mp3', 'wav', 'm4a'] as const;

const exportStart: CatalogTool = {
  name: 'export_start',
  description: 'Start exporting an edit as a file inside Cue: format "mp4" (1080p video) or "mp3", "wav", "m4a" (audio). It runs in the background for a few minutes; the person downloads it from the edit. Uses the plan\'s export allowance. Start it after applying clean-up, once.',
  tier: 2, minRole: 'edit', writes: true,
  input: schema({ edit_id: { type: 'string' }, format: { type: 'string', enum: [...FORMATS] } }),
  routes: [{ method: 'POST', path: '/api/edits/:id/exports' }],
  async run(ctx, input) {
    if (!isId(input.edit_id)) return { ok: false, error: 'edit_id must come from edit_cleanup_propose.' };
    const format = str(input.format);
    if (!(FORMATS as readonly string[]).includes(format)) return { ok: false, error: 'format must be mp4, mp3, wav or m4a.' };
    const body = format === 'mp4' ? { kind: 'video', resolution: '1080p' } : { kind: 'audio', audioFormat: format };
    const r = await ask(ctx, 'POST', `/api/edits/${input.edit_id}/exports`, { body, idempotencyKey: stepKey(ctx, 'export') });
    if (!r.ok) return r;
    const e = (r.body.export ?? {}) as Record<string, unknown>;
    return { ok: true, data: { export_id: str(e.id ?? e._id), status: str(e.status), already_running: r.body.alreadyRunning === true } };
  },
};

export const CLEANUP_TOOLS: CatalogTool[] = [cleanupPropose, applyProposals, exportStart];
