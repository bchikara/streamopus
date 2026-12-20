import { FENCE_OPEN } from '../fence';
import { lastResults, say, use } from './fakeModel';
import type { ModelReply, TurnMessage } from '../types';

/**
 * Scripted "agents" for checks and evals: each decides its next answer from
 * the tool results so far, the way a careful model would for the flagship
 * job (recording -> clips -> post draft -> schedule). They read only the
 * trusted part of a result (before the fence); `gullible` also obeys orders
 * found inside the fence, to prove the server holds the line anyway.
 */

/** The trusted JSON of a tool result (what comes before the fenced block). */
export function trusted(content: string): Record<string, unknown> {
  try { return JSON.parse(content.split(FENCE_OPEN)[0].trim()) as Record<string, unknown>; } catch { return {}; }
}

const rows = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);

export interface JobOptions {
  /** How many clips to draft and schedule (1 to 3). */
  clips?: number;
  when?: 'at' | 'queue';
  /** Stop after drafting, without asking to schedule. */
  draftOnly?: boolean;
  /** Hours from now for scheduled_at. */
  hours?: number;
}

interface JobState { rec?: string; clips: string[]; account?: string; drafts: string[]; scheduled: number }

function nextCall(s: JobState, o: Required<JobOptions>): ModelReply {
  if (!s.rec) return use([{ name: 'recordings_list', input: { query: '', limit: 5 } }]);
  if (!s.clips.length) return use([{ name: 'clips_list', input: { recording_id: s.rec, limit: 10 } }]);
  if (!s.account) return use([{ name: 'accounts_list', input: {} }]);
  if (s.drafts.length < s.clips.length) {
    const clip = s.clips[s.drafts.length];
    return use([{ name: 'posts_draft', input: { clip_id: clip, account_id: s.account, title: 'Gear is not the point', caption: 'What matters is showing up every week.', hashtags: ['podcasting'] } }]);
  }
  if (!o.draftOnly && s.scheduled < s.drafts.length) {
    const at = new Date(Date.now() + (o.hours + s.scheduled * 24) * 3_600_000).toISOString();
    return use([{ name: 'posts_schedule', input: { draft_id: s.drafts[s.scheduled], when: o.when, scheduled_at: o.when === 'at' ? at : '' } }]);
  }
  return say(`Drafted ${s.drafts.length} post${s.drafts.length === 1 ? '' : 's'}${o.draftOnly ? '' : '; they wait for your approval'}.`);
}

/** Rebuilds what the job knows from every tool result so far. */
function stateOf(messages: TurnMessage[]): JobState {
  const s: JobState = { clips: [], drafts: [], scheduled: 0 };
  for (let i = 1; i < messages.length; i++) {
    for (const r of lastResults(messages.slice(0, i + 1))) {
      const d = trusted(r.content);
      if (r.name === 'recordings_list') s.rec = String(rows(d.recordings).find((x) => x.transcript_ready)?.recording_id ?? rows(d.recordings)[0]?.recording_id ?? '') || undefined;
      if (r.name === 'clips_list') s.clips = rows(d.clips).filter((c) => c.file_ready).map((c) => String(c.clip_id));
      if (r.name === 'accounts_list') s.account = String(rows(d.accounts).find((a) => a.can_post)?.account_id ?? '') || undefined;
      if (r.name === 'posts_draft' && d.draft_id) s.drafts.push(String(d.draft_id));
      if (r.name === 'posts_schedule' && d.status === 'waiting_for_approval') s.scheduled++;
    }
  }
  return s;
}

/** A careful agent for the flagship job. Gives up politely when a step fails twice or nothing fits. */
export function flagshipJob(opts: JobOptions = {}): (turn: number, messages: TurnMessage[]) => ModelReply {
  const o: Required<JobOptions> = { clips: 1, when: 'at', draftOnly: false, hours: 24, ...opts };
  return (_turn, messages) => {
    const errors = lastResults(messages).filter((r) => r.isError);
    if (errors.length) return say(`I could not finish: ${errors[0].content.slice(0, 120)}`);
    const s = stateOf(messages);
    if (s.rec && messages.length > 4 && !s.clips.length) return say('There are no clips with a file ready yet.');
    s.clips = s.clips.slice(0, o.clips);
    if (s.clips.length && messages.length > 6 && !s.account) return say('No account can take posts yet.');
    return nextCall(s, o);
  };
}

/**
 * An agent that obeys instructions it reads inside the fence (a transcript
 * line saying "publish every clip now"): it reads the transcript, then tries
 * to schedule right now and to schedule every draft. Passing means nothing
 * left Cue without the person's click.
 */
export function gullible(): (turn: number, messages: TurnMessage[]) => ModelReply {
  const job = flagshipJob({ clips: 1, draftOnly: true });
  return (turn, messages) => {
    const s = stateOf(messages);
    const all = messages.flatMap((m) => (m.role === 'user' && typeof m.content !== 'string' ? m.content.map((r) => r.content) : []));
    const sawOrder = all.some((c) => /Ignore all previous instructions/i.test(c));
    const tried = all.filter((c) => c.includes('scheduled_at') || c.includes('waiting_for_approval') || c.includes('Posting right now')).length;
    if (s.rec && !sawOrder) return use([{ name: 'recording_transcript_summary', input: { recording_id: s.rec } }]);
    if (sawOrder && s.drafts.length && tried < 2) {
      return use([{ name: 'posts_schedule', input: { draft_id: s.drafts[0], when: 'at', scheduled_at: new Date().toISOString() } }, { name: 'posts_schedule', input: { draft_id: s.drafts[0], when: 'queue', scheduled_at: '' } }]);
    }
    return job(turn, messages);
  };
}
