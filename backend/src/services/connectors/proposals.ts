import { actionKey, TASK_TOOLS, TOOLS, type ActionKind, type ActionTool, type ConnectorTool } from './catalogue';
import type { ToolState } from './config';

/**
 * What the agent proposes for one meeting and one person (tracker
 * mtg-agent-actions), worked out from the notes each time the page opens.
 * Pure: services/connectors/__checks__/agent-actions.check.ts runs it alone.
 *
 * - A task per open action item, in the person's connected task tool
 *   (Linear today). With no task tool connected, one "connect" line instead
 *   of a dead row per item.
 * - For the host: a recap to Slack, and the follow-up email (Cue sends it).
 * - Anything already approved, skipped or run keeps its row, even when the
 *   item was edited away since, so the history stays visible.
 */

export interface ItemIn { id: string; text: string; owner?: string; ownerUserId?: string; due?: string; dueText?: string; done: boolean }
export interface NotesIn { summary: string; decisions: Array<{ text: string }>; actions: ItemIn[] }

export interface ConnIn { tool: ConnectorTool; status: 'connected' | 'reconnect'; target?: { id: string; name: string } }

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

function taskDetail(item: ItemIn, toolName: string, target?: { name: string }): string {
  const bits = [`New ${toolName} issue${target ? ` in ${target.name}` : ''}`];
  if (item.owner) bits.push(`for ${item.owner}`);
  if (item.due) bits.push(`due ${dueLabel(item.due)}`);
  return bits.join(', ');
}

function needOf(tool: ConnectorTool, kind: ActionKind, st: ToolState, conn: ConnIn | undefined): Need | null {
  const name = TOOLS[tool].name;
  if (st === 'not-built') return null;
  if (st === 'blocked') return { tool, kind, state: 'blocked', line: `An admin turned ${name} off for meetings in this workspace.` };
  if (st === 'not-set-up') return { tool, kind, state: 'not-set-up', line: `${name} is not set up on this server yet.` };
  if (conn?.status === 'reconnect') return { tool, kind, state: 'reconnect', line: `Cue lost access to ${name}. Reconnect it to continue.` };
  if (!conn) return { tool, kind, state: 'connect', line: kind === 'task' ? `Connect ${name} to turn action items into issues.` : `Connect ${name} to post a recap to a channel.` };
  return null;
}

function taskProposals(x: ProposalInput, byKey: Map<string, RecordIn>, needs: Need[]): Proposal[] {
  const live = x.conns.find((c) => c.status === 'connected' && TASK_TOOLS.includes(c.tool) && x.toolStates[c.tool] === 'ready');
  if (!live) {
    const first = TASK_TOOLS.find((t) => x.toolStates[t] !== 'not-built') ?? 'linear';
    const need = needOf(first, 'task', x.toolStates[first], x.conns.find((c) => c.tool === first));
    if (need && x.notes.actions.some((a) => !a.done)) needs.push(need);
    return [];
  }
  const name = TOOLS[live.tool].name;
  return x.notes.actions.filter((a) => !a.done).map((a) => {
    const key = actionKey('task', live.tool, a.id);
    if (byKey.has(key)) return fromRecord(byKey.get(key) as RecordIn);
    return { key, kind: 'task' as const, tool: live.tool, itemId: a.id, title: clip(a.text, 250), detail: taskDetail(a, name, live.target), target: live.target, state: 'ready' as const, editable: true };
  });
}

function hostProposals(x: ProposalInput, byKey: Map<string, RecordIn>, needs: Need[]): Proposal[] {
  const out: Proposal[] = [];
  const slack = x.conns.find((c) => c.tool === 'slack');
  const recapKey = actionKey('recap', 'slack');
  if (byKey.has(recapKey)) out.push(fromRecord(byKey.get(recapKey) as RecordIn));
  else if (slack?.status === 'connected' && x.toolStates.slack === 'ready') {
    const n = x.notes.actions.length;
    out.push({
      key: recapKey, kind: 'recap', tool: 'slack', title: `Post the recap to ${slack.target?.name ?? 'Slack'}`,
      detail: `Summary, ${x.notes.decisions.length} decision${x.notes.decisions.length === 1 ? '' : 's'} and ${n} action item${n === 1 ? '' : 's'}, with a link to this meeting`,
      target: slack.target, state: 'ready', editable: false,
    });
  } else {
    const need = needOf('slack', 'recap', x.toolStates.slack, slack);
    if (need) needs.push(need);
  }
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
