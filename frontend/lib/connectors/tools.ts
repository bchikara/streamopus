/**
 * Connected tools and the meeting agent's proposals as the app shows them
 * (backend services/connectors/, tracker mtg-agent-actions). Pure, so
 * lib/meeting/__checks__/agent-actions-view.check.mjs runs it with nothing
 * started. A tool is one of: connected, needs reconnecting, ready to connect,
 * coming soon (no OAuth app keys on this server; creators read "coming soon to Cue"), or not available yet (Cue
 * cannot act there). It is never shown as connected when it is not.
 */

export type ConnectorTool = 'linear' | 'slack' | 'jira' | 'asana' | 'notion' | 'google-calendar';
export type ToolState = 'ready' | 'not-set-up' | 'not-built';

export interface ToolConnection {
  accountName: string; status: 'connected' | 'reconnect'; lastError?: string;
  target?: { id: string; name: string }; autopilot: boolean; connectedAt: string;
}

export interface ToolView {
  tool: ConnectorTool; name: string; does: string; targetLabel: string; state: ToolState; connection: ToolConnection | null;
  /** The person picks where actions land in Settings; autopilot may be turned on; disconnect also revokes at the tool. Older servers leave them out. */
  picker?: boolean; canAutopilot?: boolean; revokes?: boolean;
}

/** One place an action can land, from GET /api/connectors/:tool/targets. `group` is the site or workspace. */
export interface Target { id: string; name: string; group?: string }

/** Targets grouped for a <select> with optgroups, in the order the tool gave them. */
export function groupTargets(ts: ReadonlyArray<Target>): Array<{ group: string; items: Target[] }> {
  const out: Array<{ group: string; items: Target[] }> = [];
  for (const t of ts) {
    const g = t.group ?? '';
    const last = out.find((x) => x.group === g);
    if (last) last.items.push(t); else out.push({ group: g, items: [t] });
  }
  return out;
}

/** What the picker says when the tool lists nothing. Notion only shows what the person shared with Cue. */
export function emptyTargets(t: Pick<ToolView, 'tool' | 'name' | 'targetLabel'>): string {
  if (t.tool === 'notion') return 'Nothing is shared with Cue yet. Reconnect Notion and pick the pages or databases Cue may add to.';
  return `${t.name} lists no ${t.targetLabel.toLowerCase()} Cue can use. Check your access in ${t.name}, then reload.`;
}

/** The autopilot hint per tool, or null when the tool always waits for approval. */
export function autopilotHint(t: Pick<ToolView, 'tool' | 'canAutopilot'>): string | null {
  if (t.canAutopilot === false || t.tool === 'google-calendar') return null;
  if (t.tool === 'slack') return 'After a meeting you hosted, post the recap without asking.';
  if (t.tool === 'notion') return 'After a meeting you hosted, add the recap without asking.';
  return 'After a meeting you hosted, make issues for your own action items without asking.';
}

/** The disconnect question: tools without a revoke endpoint (Jira) say where to remove Cue. */
export function disconnectLine(t: Pick<ToolView, 'tool' | 'name' | 'revokes'>): string {
  if (t.revokes === false || t.tool === 'jira') return `Disconnect ${t.name}? Cue forgets its access. ${t.name === 'Jira' ? 'Atlassian keeps Cue listed until you remove it under Connected apps in your Atlassian account.' : ''}`.trim();
  return `Disconnect ${t.name}? Cue tells ${t.name} to forget its access.`;
}

export type LogEvent = 'connected' | 'disconnected' | 'lost-access' | 'approved' | 'autopilot' | 'done' | 'failed' | 'skipped' | 'undo-skip';
export interface LogView { at: string; tool: string; event: LogEvent; detail?: string; meetingId?: string }

export type ActionKind = 'task' | 'recap' | 'followup' | 'event';
export type ProposalState = 'ready' | 'running' | 'done' | 'failed' | 'skipped';

export interface Proposal {
  key: string; kind: ActionKind; tool: ConnectorTool | 'cue'; itemId?: string; title: string; detail: string;
  target?: { id: string; name: string }; state: ProposalState; how?: 'manual' | 'autopilot';
  result?: { url: string; label: string }; error?: string; editable: boolean;
}

export interface Need { tool: ConnectorTool; kind: ActionKind; state: 'connect' | 'reconnect' | 'not-set-up' | 'blocked'; line: string }

export type ToolPhase = 'connected' | 'reconnect' | 'connect' | 'not-set-up' | 'not-built';

export function phaseOf(t: Pick<ToolView, 'state' | 'connection'>): ToolPhase {
  if (t.state === 'not-built') return 'not-built';
  if (t.state === 'not-set-up') return 'not-set-up';
  if (!t.connection) return 'connect';
  return t.connection.status === 'reconnect' ? 'reconnect' : 'connected';
}

/** The one line under a tool's name in Settings. */
export function toolLine(t: ToolView): string {
  const p = phaseOf(t);
  if (p === 'not-built') return 'Not available yet.';
  // lib/availability.ts 'soon' wording, inlined: this file runs bare under node's type stripping in its check.
  if (p === 'not-set-up') return `${t.name} is coming soon to Cue.`;
  if (p === 'connect') return t.does;
  const c = t.connection as ToolConnection;
  if (p === 'reconnect') return c.lastError || `Cue lost access to ${t.name}. Reconnect it.`;
  return `Connected as ${c.accountName}${c.target ? ` · ${t.targetLabel}: ${c.target.name}` : ''}`;
}

/** The task tools in the export menu: what each row says and does. */
export interface MenuEntry { tool: ConnectorTool; name: string; note: string; act: 'review' | 'connect' | 'none' }

export function taskMenu(tools: ReadonlyArray<ToolView>): MenuEntry[] {
  const order: ConnectorTool[] = ['linear', 'jira', 'asana', 'notion', 'google-calendar'];
  return order.map((id) => tools.find((t) => t.tool === id)).filter((t): t is ToolView => Boolean(t)).map((t) => {
    const p = phaseOf(t);
    if (p === 'connected') return { tool: t.tool, name: t.name, note: 'Review below', act: 'review' };
    if (p === 'reconnect') return { tool: t.tool, name: t.name, note: 'Reconnect', act: 'connect' };
    if (p === 'connect') return { tool: t.tool, name: t.name, note: 'Connect', act: 'connect' };
    return { tool: t.tool, name: t.name, note: p === 'not-set-up' ? 'Coming soon' : 'Not available yet', act: 'none' };
  });
}

export const NEED_BUTTON: Record<Need['state'], string | null> = { connect: 'Connect', reconnect: 'Reconnect', 'not-set-up': null, blocked: null };

/** Open proposals first (in the order the server gave), then what already ran. */
export function splitProposals(ps: ReadonlyArray<Proposal>): { open: Proposal[]; finished: Proposal[] } {
  const open = ps.filter((p) => p.state === 'ready' || p.state === 'failed' || p.state === 'running' || p.state === 'skipped');
  return { open, finished: ps.filter((p) => p.state === 'done') };
}

export function approveLabel(p: Pick<Proposal, 'kind' | 'state'> & { tool?: Proposal['tool'] }): string {
  if (p.state === 'failed') return 'Try again';
  if (p.kind === 'task') return 'Create';
  if (p.kind === 'recap') return p.tool === 'notion' ? 'Add' : 'Post';
  if (p.kind === 'event') return 'Add to calendar';
  return 'Send';
}

/** Which proposals take a changed title before approving, and what the field is called. */
export function titleField(p: Pick<Proposal, 'kind' | 'editable' | 'state'>): string | null {
  if (!p.editable || (p.state !== 'ready' && p.state !== 'failed')) return null;
  if (p.kind === 'task') return 'Issue title';
  if (p.kind === 'event') return 'Event title';
  return null;
}

export function countLine(ps: ReadonlyArray<Proposal>): string {
  const ready = ps.filter((p) => p.state === 'ready').length;
  const done = ps.filter((p) => p.state === 'done').length;
  if (!ps.length) return 'Nothing to do from this meeting yet.';
  const parts = [ready ? `${ready} to review` : '', done ? `${done} done` : ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Nothing waiting.';
}

/** Coming back from a tool's sign-in page: one calm line, or none. */
export function returnLine(q: { tool: string | null; connected: string | null; name: string | null; error: string | null }, names: Record<string, string>): { ok: boolean; text: string } | null {
  if (!q.tool || !names[q.tool]) return null;
  if (q.error) return { ok: false, text: q.error };
  if (q.connected) return { ok: true, text: `Connected ${names[q.tool]}${q.name ? ` as ${q.name}` : ''}.` };
  return null;
}

const EVENT_WORD: Record<LogEvent, string> = {
  connected: 'Connected', disconnected: 'Disconnected', 'lost-access': 'Lost access', approved: 'Approved', autopilot: 'Autopilot ran',
  done: 'Done', failed: 'Failed', skipped: 'Skipped', 'undo-skip': 'Brought back',
};

export function logLine(l: LogView, names: Record<string, string>): string {
  const tool = names[l.tool] ?? (l.tool === 'cue' ? 'Cue' : l.tool);
  return `${EVENT_WORD[l.event] ?? l.event} · ${tool}${l.detail ? ` · ${l.detail}` : ''}`;
}

/** The result link only when it is a real web address (never a script or a relative path). */
export const safeLink = (url: string | undefined): string | null => (url && /^https:\/\/[^\s]+$/i.test(url) ? url : null);
