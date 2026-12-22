import type { AgentRun, AgentUsage, Approval, RunStatus, RunStep, RunSummary } from './api';

/**
 * What the Ask Cue panel says, in plain words (pure, checked by
 * lib/agent/__checks__/ask-cue-view.check.mjs). Everything the model wrote
 * is shown as text only: these helpers return strings, never markup.
 */

export const ASK_CUE_EVENT = 'cue:ask-cue-open';
export interface AskCueOpen { task?: string; start?: boolean }

/** Opens the panel from anywhere (⌘K, the app bar, a recording's button). `start`: begin at once (the person typed the task themselves). */
export function openAskCue(detail: AskCueOpen = {}): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<AskCueOpen>(ASK_CUE_EVENT, { detail }));
}

/**
 * ⌘K's way into Ask Cue (components/tape/home/CommandK.tsx): what the person
 * typed, when it is not a known command, becomes "Ask Cue: <text>". Offered
 * when nothing matches, or when the text reads as a request (three words or
 * more) even if a place matched one word of it. One or two words that match
 * a place ("lib") never offer it. Enter opens the panel and starts the task:
 * the person wrote it, so it needs no second press (the panel shows the
 * steps, Stop and every approval).
 */

export interface AskCommand { id: string; label: string; hint: string; run: () => void }

export function askCueText(q: string): string {
  return q.replace(/\s+/g, ' ').trim().slice(0, 2000);
}

export function askCueCommand(q: string, found: number): AskCommand | null {
  const text = askCueText(q);
  if (text.length < 3) return null;
  const words = text.split(' ').length;
  if (found > 0 && words < 3) return null;
  const shown = text.length > 70 ? `${text.slice(0, 69)}…` : text;
  return { id: 'ask-cue', label: `Ask Cue: ${shown}`, hint: 'AI', run: () => openAskCue({ task: text, start: true }) };
}

/** The first job (agent-job-recording-to-posts): one recording to clips, posts and a schedule, all waiting for approval. */
export function recordingToPostsTask(name: string): string {
  const n = name.replace(/\s+/g, ' ').trim().slice(0, 120) || 'my latest recording';
  return `Find the best 5 clips in "${n}", draft posts for my connected accounts, and schedule one a day starting tomorrow.`;
}

/** Comment triage (agent-job-comment-triage): the inbox's "Reply with Ask Cue". */
export const COMMENT_TRIAGE_TASK = 'Go through my new comments: draft replies to the questions and kind ones, leave spam and abuse alone, and give me one list of replies to approve.';

/** Episode clean up (agent-job-episode-cleanup): a take's "Clean up with Ask Cue". Ids keep the run on the right take and edit. */
export function cleanupTask(recordingId: string, editId?: string | null): string {
  const which = editId ? `edit ${editId} of recording ${recordingId}` : `recording ${recordingId}`;
  return `Clean up ${which}: remove the filler words and long silences, add chapters, then export it as an MP4.`;
}

/** The panel's job chips: each fills the box with a job Ask Cue knows. */
export const JOB_CHIPS: ReadonlyArray<{ label: string; task: string }> = [
  { label: 'Turn a recording into posts', task: 'Turn my latest recording into posts for this week' },
  { label: 'Reply to my comments', task: COMMENT_TRIAGE_TASK },
  { label: 'Clean up my latest episode', task: 'Clean up my latest recording: remove the filler words and long silences, add chapters, then export it as an MP4.' },
  { label: 'What did best last month?', task: 'Which of my clips did best last month?' },
];

export type PanelState =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'read-only' }
  | { kind: 'out'; why: 'plan' | 'month' | 'day' | 'ai' }
  | { kind: 'ready'; tasksLeft: number | null };

export function panelState(u: { usage: AgentUsage; available: boolean } | null): PanelState {
  if (!u) return { kind: 'loading' };
  if (!u.available) return { kind: 'unavailable' };
  const s = u.usage;
  if (!s.enforced) return { kind: 'ready', tasksLeft: null };
  if (s.readOnly) return { kind: 'read-only' };
  if (s.tasksLeft > 0) return { kind: 'ready', tasksLeft: s.tasksLeft };
  if (s.tasksAllowed <= 0) return { kind: 'out', why: 'plan' };
  if (s.tasksUsed >= s.tasksAllowed) return { kind: 'out', why: 'month' };
  if (s.usedToday >= s.dailyCap) return { kind: 'out', why: 'day' };
  return { kind: 'out', why: 'ai' };
}

export const STATE_LINE: Record<Exclude<PanelState['kind'], 'ready' | 'loading'>, string> = {
  unavailable: 'Ask Cue is coming soon to Cue. Everything it would do still works by hand.',
  'read-only': 'Your trial has ended, so Ask Cue is paused. Choose a plan to carry on.',
  out: '',
};

export const OUT_LINE: Record<'plan' | 'month' | 'day' | 'ai', string> = {
  plan: 'Ask Cue is part of a paid plan. Choose a plan to turn it on.',
  month: 'You have used this month’s Ask Cue tasks. They come back next month, or choose a plan with more.',
  day: 'You have used today’s Ask Cue tasks. Try again tomorrow.',
  ai: 'Your AI allowance for this month is used up. It comes back next month, or choose a plan with more.',
};

/**
 * One line under the box: what a task costs, in tasks. People count tasks,
 * not dollars, so the AI held back while it works is not shown here. While
 * usage loads the line says it is checking; Start still works then, and the
 * server refuses a task that is not allowed (refusalLine).
 */
export function usageLine(u: AgentUsage | null, state: PanelState): string {
  if (state.kind === 'loading') return 'Checking your tasks…';
  if (!u || state.kind !== 'ready') return '';
  if (state.tasksLeft === null) return 'Uses 1 task.';
  return `Uses 1 of your ${state.tasksLeft} task${state.tasksLeft === 1 ? '' : 's'} left this month.`;
}

/** Why a start was refused, by the server's code. */
export function refusalLine(code: string | undefined, status: number, message: string): string {
  if (code === 'ai-unavailable') return STATE_LINE.unavailable;
  if (code === 'busy') return 'Ask Cue is already working on a task. Stop it or wait for it to finish.';
  if (code === 'read-only') return STATE_LINE['read-only'];
  if (code === 'plan-feature') return OUT_LINE.plan;
  if (code === 'agent-limit') return OUT_LINE.month;
  if (code === 'agent-daily') return OUT_LINE.day;
  if (code === 'ai-limit') return OUT_LINE.ai;
  if (status === 0) return 'Cue could not be reached. Check your connection and try again.';
  if (status === 429) return 'That is a lot of tasks at once. Wait a minute and try again.';
  return message || 'Could not start the task. Try again.';
}

const TOOL_LABEL: Record<string, string> = {
  recordings_list: 'Looked at your recordings',
  recording_transcript_summary: 'Read a recording’s transcript',
  clips_list: 'Looked at the clips',
  accounts_list: 'Checked your connected accounts',
  posts_list: 'Looked at your posts',
  best_times: 'Checked the best times to post',
  analytics_summary: 'Read your results',
  publisher_drafts_list: 'Looked at the Publisher’s drafts',
  clips_find: 'Looked for the best clips',
  clip_create: 'Made a clip',
  clip_render: 'Started making a clip’s video',
  posts_draft: 'Wrote a post draft',
  posts_schedule: 'Prepared a post to schedule',
  publisher_approve_draft: 'Prepared a Publisher draft to approve',
  comments_list: 'Read your new comments',
  comment_draft_reply: 'Drafted a reply',
  comments_send_replies: 'Prepared replies to send',
  edit_cleanup_propose: 'Found what to clean up',
  edit_apply_proposals: 'Cleaned up the edit (undo from Versions)',
  export_start: 'Started an export',
};

export const toolLabel = (tool: string | undefined): string => (tool && TOOL_LABEL[tool]) || 'Used a tool';

/** The line a step shows (plain text). Approvals are cards of their own, so they read as "waits for you". */
export function stepLine(s: RunStep): string {
  if (s.kind === 'text') return (s.text ?? '').trim();
  if (s.kind === 'approval') return `${toolLabel(s.tool)}: waits for your approval`;
  return s.ok === false ? `${toolLabel(s.tool)} (did not work)` : toolLabel(s.tool);
}

/** A step as the list shows it: its line, and how many identical failed tries in a row it stands for. */
export interface StepRow { step: RunStep; line: string; times: number }

/**
 * The steps to list. The model's last words are the answer shown once below
 * the list, so once the run is over that text step is left out here. A failed
 * tool tried again the same way right after shows as one line with "×2".
 */
export function stepRows(run: Pick<AgentRun, 'steps' | 'status' | 'finalText'>): StepRow[] {
  const steps = run.steps.filter((s) => stepLine(s));
  const answer = run.finalText.trim();
  if (run.status !== 'running' && answer) {
    let last = -1;
    steps.forEach((s, i) => { if (s.kind === 'text') last = i; });
    // Only when that last text is the answer (a step keeps the first 1000 characters of it); earlier words always stay.
    const said = last >= 0 ? (steps[last].text ?? '').trim() : '';
    if (said && (said === answer || answer.startsWith(said))) steps.splice(last, 1);
  }
  const rows: StepRow[] = [];
  for (const s of steps) {
    const prev = rows[rows.length - 1];
    if (prev && s.kind === 'tool' && s.ok === false && prev.step.kind === 'tool' && prev.step.ok === false && prev.step.tool === s.tool) prev.times++;
    else rows.push({ step: s, line: stepLine(s), times: 1 });
  }
  return rows;
}

/** It said "done" but nothing came of it: a tool failed and there is no draft or approval to show. */
export function couldNotFinish(run: Pick<AgentRun, 'steps' | 'status' | 'drafts' | 'approvals'>): boolean {
  return run.status === 'done' && run.approvals.length === 0 && run.drafts.length === 0 && run.steps.some((s) => s.kind === 'tool' && s.ok === false);
}

/** The heading of a run: honest when a "done" run could not do the work. */
export function runHeading(run: Pick<AgentRun, 'steps' | 'status' | 'drafts' | 'approvals'>): string {
  return couldNotFinish(run) ? 'Couldn’t finish' : STATUS_LABEL[run.status];
}

/** The end line of a run, from its outcome: "Nothing leaves Cue…" only when something waits for the person. */
export function runEndLine(run: Pick<AgentRun, 'steps' | 'status' | 'drafts' | 'approvals' | 'reason' | 'counted'>): string {
  if (run.status !== 'done') return endLine(run.status, run.reason, run.counted);
  if (couldNotFinish(run)) return 'Some steps did not work on Cue’s side, so nothing was prepared. Try again in a moment.';
  if (actionable(run.approvals).length > 0) return 'Done. Nothing leaves Cue until you approve it.';
  return 'Done.';
}

export const STATUS_LABEL: Record<RunStatus, string> = {
  running: 'Working', done: 'Done', stopped: 'Stopped', timeout: 'Took too long', limit: 'Hit its step limit',
  budget: 'Hit its spending limit', refused: 'Declined the task', failed: 'Did not finish',
};

/** Whether it counted, said after an early end (backend budget.ts: a task counts once a tool call worked). */
const countedTail = (counted: boolean): string => (counted ? ' It was counted as a task because it already did work.' : ' It had not done anything yet, so it was not counted as a task.');

/** The end line under a finished run. `counted` comes from the server. */
export function endLine(status: RunStatus, reason?: string, counted = false): string {
  if (status === 'done') return 'Done. Nothing leaves Cue until you approve it.';
  if (status === 'stopped') return counted ? 'Stopped – counted as a task because it already did work. Nothing it prepared can be approved now.' : 'Stopped before it did anything, so it was not counted as a task.';
  if (status === 'timeout') return `It ran out of time (5 minutes) and stopped.${countedTail(counted)}${counted ? ' Nothing it prepared can be approved now.' : ''}`;
  if (status === 'limit') return 'It reached the most steps one task may take. What it made so far is below.';
  if (status === 'budget') return 'It reached the most AI one task may use. What it made so far is below.';
  if (status === 'refused') return 'Ask Cue would not do this task. Try asking another way.';
  if (reason === 'interrupted') return `Cue restarted while it worked, so it stopped.${countedTail(counted)}`;
  return `Something went wrong on Cue’s side and it stopped.${countedTail(counted)} Try again.`;
}

export const isOver = (s: RunStatus): boolean => s !== 'running';

/** History row: the cost in tasks, never dollars. */
export function runCost(r: Pick<RunSummary, 'status' | 'counted'>): string {
  if (r.status === 'running') return 'Working';
  return r.counted ? '1 task' : 'Not counted';
}

const PLATFORM: Record<string, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X' };
export const platformName = (p: unknown): string => (typeof p === 'string' && PLATFORM[p]) || 'a connected account';

export const EDITABLE_TEXT = ['title', 'description', 'caption', 'commentary', 'text'] as const;
const FIELD_LABEL: Record<string, string> = { title: 'Title', description: 'Description', caption: 'Caption', commentary: 'Post text', text: 'Post text' };
export const fieldLabel = (k: string): string => FIELD_LABEL[k] ?? k;

export interface AccountRef { id: string; name: string; handle?: string }

export interface ApprovalView {
  what: string; platform: string; account: string; when: string;
  /** YouTube only: private, unlisted or public. */
  privacy: string | null;
  /** The words, in the order shown; keys can be edited (backend approvalEdits.ts). */
  fields: Array<{ key: string; label: string; value: string }>;
  editable: boolean;
  edited: boolean;
}

function whenText(p: Record<string, unknown>, fmt: (iso: string) => string): string {
  if (p.when === 'queue') return 'At your next free posting time';
  const at = typeof p.scheduled_at === 'string' ? p.scheduled_at : typeof p.proposed_at === 'string' ? p.proposed_at : '';
  return at ? fmt(at) : 'At the Publisher’s proposed time';
}

export function approvalView(a: Approval, accounts: AccountRef[], fmt: (iso: string) => string): ApprovalView {
  const p = a.preview ?? {};
  const fields = (p.fields && typeof p.fields === 'object' ? p.fields : {}) as Record<string, unknown>;
  const platform = platformName(p.platform);
  const acc = accounts.find((x) => x.id === p.account_id);
  return {
    what: a.tool === 'publisher_approve_draft' ? `Approve a Publisher post on ${platform}` : `Schedule a post on ${platform}`,
    platform,
    account: acc ? `${acc.name}${acc.handle ? ` (${acc.handle})` : ''}` : 'An account that is no longer connected',
    when: whenText(p, fmt),
    privacy: p.platform === 'youtube' && typeof fields.privacy === 'string' ? fields.privacy : null,
    fields: EDITABLE_TEXT.filter((k) => typeof fields[k] === 'string').map((k) => ({ key: k, label: fieldLabel(k), value: String(fields[k]) })),
    editable: a.tool === 'posts_schedule' && a.status === 'pending',
    edited: p.edited === true,
  };
}

/** The edits to send: only keys the person changed. */
export function changedEdits(view: ApprovalView, draft: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of view.fields) if (draft[f.key] !== undefined && draft[f.key] !== f.value) out[f.key] = draft[f.key];
  if (view.privacy !== null && draft.privacy !== undefined && draft.privacy !== view.privacy) out.privacy = draft.privacy;
  return out;
}

export const APPROVAL_STATUS: Record<string, string> = {
  pending: 'Waiting for you', running: 'Sending', done: 'Approved', failed: 'Did not go through', declined: 'Declined', expired: 'Ran out of time',
};

/** Pending approvals the person can act on now (they carry a token). */
export const actionable = (list: Approval[]): Approval[] => list.filter((a) => a.status === 'pending' && Boolean(a.token));

/** Approvals that are posts (one card each, "Approve all" groups them); a reply group is one card of its own. */
export const POST_TOOLS: readonly string[] = ['posts_schedule', 'publisher_approve_draft'];
export const isReplyGroup = (a: Pick<Approval, 'tool'>): boolean => a.tool === 'comments_send_replies';

export interface ReplyRow { commentId: string; platform: string; account: string; author: string; comment: string; reply: string; category: string }

/** The replies of a group approval, as the card lists them (plain strings only). */
export function replyRows(a: Pick<Approval, 'preview'>): ReplyRow[] {
  const list: unknown[] = Array.isArray(a.preview?.replies) ? a.preview.replies : [];
  const s = (v: unknown): string => (typeof v === 'string' ? v : '');
  return list.filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object').map((r) => ({
    commentId: s(r.comment_id), platform: platformName(r.platform), account: s(r.account), author: s(r.author) || 'A viewer', comment: s(r.comment), reply: s(r.reply), category: s(r.category),
  })).filter((r) => r.commentId);
}

/** The edits a group approval sends: changed words, and "" for each reply left out (backend approvalEdits.ts). */
export function replyEdits(rows: ReplyRow[], draft: Record<string, string>, skip: ReadonlySet<string>): Record<string, Record<string, string>> {
  const out: Record<string, string> = {};
  for (const r of rows) {
    if (skip.has(r.commentId)) out[r.commentId] = '';
    else if (draft[r.commentId] !== undefined && draft[r.commentId].trim() !== r.reply) out[r.commentId] = draft[r.commentId].trim();
  }
  return Object.keys(out).length ? { replies: out } : {};
}

/** The group's send button: "Send 3 replies". */
export const sendLabel = (n: number): string => `Send ${n} ${n === 1 ? 'reply' : 'replies'}`;

/** After a refused Approve: what to say. 502 = try again (nothing happened); 409/410/403/404 = not done. */
export function confirmFailLine(status: number, message: string): string {
  if (status === 502 || status === 0) return 'It did not go through yet. Nothing was posted; try again.';
  if (status === 410) return 'This approval ran out of time. Ask Cue to prepare it again.';
  if (status === 409) return message || 'This was already decided.';
  if (status === 403) return 'This approval is not valid any more. Close and reopen the task.';
  if (status === 404) return 'This approval was not found.';
  return message || 'It did not go through. Try again.';
}
