import { actionKey, RECAP_TOOLS, TASK_TOOLS, TOOLS, type ActionKind, type ActionTool, type ConnectorTool } from './catalogue';
import type { ToolState } from './config';

/**
 * What the agent proposes for one meeting and one person (tracker
 * mtg-agent-actions), worked out from the notes each time the page opens.
 * Pure: services/connectors/__checks__/agent-actions.check.ts runs it alone.
 *
 * - A task per open action item, in the person's task tool (Linear, Jira or
 *   Asana; with more than one connected, the one connected last). With no
 *   task tool connected, one "connect" line instead of a dead row per item.
 * - For the host: a recap to each connected recap tool (Slack channel,
 *   Notion page or database), the next meeting drafted on Google Calendar
 *   (when connected; never by autopilot), and the follow-up email (Cue
 *   sends it).
 * - Anything already approved, skipped or run keeps its row, even when the
 *   item was edited away since, so the history stays visible.
 */

export interface ItemIn { id: string; text: string; owner?: string; ownerUserId?: string; due?: string; dueText?: string; done: boolean }
export interface NotesIn { summary: string; decisions: Array<{ text: string }>; actions: ItemIn[] }

export interface ConnIn { tool: ConnectorTool; status: 'connected' | 'reconnect'; target?: { id: string; name: string }; connectedAt?: Date }

/** The next meeting the calendar draft would hold: when (already in words, the host's zone), how long, how many invitees with an email. */
export interface NextEventIn { title: string; when: string; minutes: number; invitees: number }

export interface RecordIn {
  key: string; kind: ActionKind; tool: string; itemId?: string; title: string; status: 'running' | 'done' | 'failed' | 'skipped';
  how: 'manual' | 'autopilot'; result?: { url: string; label: string }; error?: string; finishedAt?: Date; target?: { id: string; name: string };
}

export type ProposalState = 'ready' | 'running' | 'done' | 'failed' | 'skipped';

export interface Proposal {
  key: string;
  kind: ActionKind;
  tool: ActionTool;
  itemId?: string;
  title: string;
  /** One line on what happens on approve, or what happened. */
  detail: string;
  target?: { id: string; name: string };
  state: ProposalState;
  how?: 'manual' | 'autopilot';
  result?: { url: string; label: string };
  error?: string;
  /** The title may be changed before approving. */
  editable: boolean;
}

/** A tool the person could connect to get more proposals. */
export interface Need { tool: ConnectorTool; kind: ActionKind; state: 'connect' | 'reconnect' | 'not-set-up' | 'blocked'; line: string }

export interface ProposalInput {
  notes: NotesIn;
  host: boolean;
  conns: ConnIn[];
  records: RecordIn[];
  toolStates: Record<ConnectorTool, ToolState>;
  followUp: { sentAt?: Date; recipients: number };
  /** Host only: the next meeting to draft on the calendar. */
  nextEvent?: NextEventIn;
}

export function dueLabel(day: string | undefined): string {
  if (!day) return '';
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return day;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function fromRecord(r: RecordIn): Proposal {
  const detail = r.status === 'done' ? (r.how === 'autopilot' ? 'Done by autopilot' : 'Done')
    : r.status === 'skipped' ? 'Skipped' : r.status === 'running' ? 'Working on it' : r.error || 'That did not go through.';
  return {
    key: r.key, kind: r.kind, tool: r.tool as ActionTool, itemId: r.itemId, title: r.title, detail, target: r.target,
    state: r.status, how: r.how, result: r.result, error: r.error, editable: r.status === 'failed',
  };
}

function taskDetail(item: ItemIn, tool: ConnectorTool, target?: { name: string }): string {
  const bits = [`New ${TOOLS[tool].name} ${TOOLS[tool].noun}${target ? ` in ${target.name}` : ''}`];
  if (item.owner) bits.push(`for ${item.owner}`);
  if (item.due) bits.push(`due ${dueLabel(item.due)}`);
  return bits.join(', ');
}

const CONNECT_LINE: Record<ActionKind, (name: string) => string> = {
  task: (n) => `Connect ${n} to turn action items into issues.`,
  recap: (n) => `Connect ${n} to post a recap to a channel.`,
  event: (n) => `Connect ${n} to draft the next meeting on your calendar.`,
  followup: (n) => `Connect ${n}.`,
};

function needOf(tool: ConnectorTool, kind: ActionKind, st: ToolState, conn: ConnIn | undefined): Need | null {
  const name = TOOLS[tool].name;
  if (st === 'not-built') return null;
  if (st === 'blocked') return { tool, kind, state: 'blocked', line: `An admin turned ${name} off for meetings in this workspace.` };
  if (st === 'not-set-up') return { tool, kind, state: 'not-set-up', line: `${name} is not set up on this server yet.` };
  if (conn?.status === 'reconnect') return { tool, kind, state: 'reconnect', line: `Cue lost access to ${name}. Reconnect it to continue.` };
  if (!conn) return { tool, kind, state: 'connect', line: CONNECT_LINE[kind](name) };
  return null;
}

/** The person's task tool: connected last first, then the catalogue's order. */
function byRecency(conns: ConnIn[]): ConnIn[] {
  const at = (c: ConnIn) => (c.connectedAt ? new Date(c.connectedAt).getTime() : 0);
  return [...conns].sort((a, b) => at(b) - at(a) || TASK_TOOLS.indexOf(a.tool) - TASK_TOOLS.indexOf(b.tool));
}

function taskProposals(x: ProposalInput, byKey: Map<string, RecordIn>, needs: Need[]): Proposal[] {
  const mine = byRecency(x.conns.filter((c) => TASK_TOOLS.includes(c.tool)));
  const live = mine.find((c) => c.status === 'connected' && x.toolStates[c.tool] === 'ready');
  if (!live) {
    const lost = mine.find((c) => c.status === 'reconnect' && x.toolStates[c.tool] === 'ready');
    const first = lost?.tool ?? TASK_TOOLS.find((t) => x.toolStates[t] !== 'not-built') ?? 'linear';
    const need = needOf(first, 'task', x.toolStates[first], x.conns.find((c) => c.tool === first));
    if (need && x.notes.actions.some((a) => !a.done)) needs.push(need);
    return [];
  }
  return x.notes.actions.filter((a) => !a.done).map((a) => {
    const key = actionKey('task', live.tool, a.id);
    if (byKey.has(key)) return fromRecord(byKey.get(key) as RecordIn);
    return { key, kind: 'task' as const, tool: live.tool, itemId: a.id, title: clip(a.text, 250), detail: taskDetail(a, live.tool, live.target), target: live.target, state: 'ready' as const, editable: true };
  });
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

function recapProposal(tool: ConnectorTool, conn: ConnIn, x: ProposalInput): Proposal {
  const what = `Summary, ${plural(x.notes.decisions.length, 'decision')} and ${plural(x.notes.actions.length, 'action item')}`;
  if (tool === 'notion') {
    const where = conn.target ? conn.target.name : 'Notion';
    return {
      key: actionKey('recap', tool), kind: 'recap', tool, title: `Add the recap to ${where}`, target: conn.target, state: 'ready', editable: false,
      detail: conn.target ? `${what}, with a link to this meeting` : 'Pick a page or database in Settings > Connected tools first',
    };
  }
  return {
    key: actionKey('recap', tool), kind: 'recap', tool, title: `Post the recap to ${conn.target?.name ?? TOOLS[tool].name}`,
    detail: `${what}, with a link to this meeting`, target: conn.target, state: 'ready', editable: false,
  };
}

function recapProposals(x: ProposalInput, byKey: Map<string, RecordIn>, needs: Need[]): Proposal[] {
  const out: Proposal[] = [];
  let lost = false;
  for (const tool of RECAP_TOOLS) {
    const key = actionKey('recap', tool);
    const conn = x.conns.find((c) => c.tool === tool);
    if (byKey.has(key)) { out.push(fromRecord(byKey.get(key) as RecordIn)); continue; }
    if (conn?.status === 'connected' && x.toolStates[tool] === 'ready') { out.push(recapProposal(tool, conn, x)); continue; }
    if (conn?.status === 'reconnect' && x.toolStates[tool] === 'ready') { needs.push(needOf(tool, 'recap', 'ready', conn) as Need); lost = true; }
  }
  if (!out.length && !lost) {
    const need = needOf('slack', 'recap', x.toolStates.slack, x.conns.find((c) => c.tool === 'slack'));
    if (need) needs.push(need);
  }
  return out;
}

function eventProposal(x: ProposalInput, byKey: Map<string, RecordIn>, needs: Need[]): Proposal[] {
  const tool = 'google-calendar' as const;
  const key = actionKey('event', tool);
  if (byKey.has(key)) return [fromRecord(byKey.get(key) as RecordIn)];
  const st = x.toolStates[tool];
  const conn = x.conns.find((c) => c.tool === tool);
  if (st !== 'ready') return [];
  if (conn?.status !== 'connected') {
    const need = needOf(tool, 'event', st, conn);
    if (need) needs.push(need);
    return [];
  }
  const e = x.nextEvent;
  if (!e) return [];
  const who = e.invitees ? `${plural(e.invitees, 'invitee')} from this meeting, no invites sent` : 'No one from this meeting has an email to invite';
  return [{
    key, kind: 'event', tool, title: clip(e.title, 250), target: conn.target, state: 'ready', editable: true,
    detail: `Tentative, ${e.when}, ${e.minutes} min. ${who}`,
  }];
}

function hostProposals(x: ProposalInput, byKey: Map<string, RecordIn>, needs: Need[]): Proposal[] {
  const out: Proposal[] = [...recapProposals(x, byKey, needs), ...eventProposal(x, byKey, needs)];
  const fuKey = actionKey('followup', 'cue');
  if (byKey.has(fuKey)) out.push(fromRecord(byKey.get(fuKey) as RecordIn));
  else if (x.followUp.sentAt) {
    out.push({ key: fuKey, kind: 'followup', tool: 'cue', title: 'Send the follow-up email', detail: 'Already sent from the follow-up below', state: 'done', editable: false });
  } else if (x.followUp.recipients > 0) {
    const r = x.followUp.recipients;
    out.push({ key: fuKey, kind: 'followup', tool: 'cue', title: 'Send the follow-up email', detail: `The draft below, to ${r} ${r === 1 ? 'person' : 'people'} from the meeting`, state: 'ready', editable: false });
  }
  return out;
}

/**
 * When the calendar draft holds the next meeting: a week after this one
 * started, on the quarter hour, moved on by weeks until it is in the future;
 * as long as this one ran (15 min to 2 h, rounded to 15), else 30 minutes.
 */
export function nextSlot(startedAt: Date, endedAt: Date | undefined, now: number): { start: Date; minutes: number } {
  const Q = 15 * 60_000;
  const WEEK = 7 * 24 * 3600_000;
  let start = Math.round(startedAt.getTime() / Q) * Q + WEEK;
  while (start <= now) start += WEEK;
  const ran = endedAt ? Math.round((endedAt.getTime() - startedAt.getTime()) / Q) * 15 : 0;
  return { start: new Date(start), minutes: ran >= 15 ? Math.min(ran, 120) : 30 };
}

/** "Mon, Dec 7, 10:00 AM" in the host's zone (falls back to UTC on an unknown zone). */
export function whenLabel(start: Date, zone: string): string {
  const opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  try {
    return start.toLocaleString('en-US', { ...opts, timeZone: zone });
  } catch {
    return `${start.toLocaleString('en-US', { ...opts, timeZone: 'UTC' })} UTC`;
  }
}

export function buildProposals(x: ProposalInput): { proposals: Proposal[]; needs: Need[] } {
  const byKey = new Map(x.records.map((r) => [r.key, r]));
  const needs: Need[] = [];
  const proposals = [...taskProposals(x, byKey, needs), ...(x.host ? hostProposals(x, byKey, needs) : [])];
  const shown = new Set(proposals.map((p) => p.key));
  for (const r of x.records) if (!shown.has(r.key) && r.status !== 'skipped') proposals.push(fromRecord(r));
  return { proposals, needs };
}

/** What an approve may carry: a changed title for a task. Returns the error words, or the clean title. */
export function checkTitle(v: unknown, fallback: string): { title: string } | string {
  if (v === undefined || v === null) return { title: fallback };
  if (typeof v !== 'string') return 'title must be text';
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t) return 'Write a title first';
  if (t.length > 250) return 'Keep the title under 250 characters';
  return { title: t };
}
