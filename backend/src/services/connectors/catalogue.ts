/**
 * What the meeting agent can do and where (tracker mtg-agent-actions). Pure,
 * so the frontend mirrors it and the checks read it without a database.
 *
 * Tools are the places an action lands. `built` says whether Cue has the
 * code to act there today; a tool that is built but has no OAuth app keys on
 * this server is "not set up" (config.ts) and says so, never faked. Kinds are
 * what an action does:
 *
 * - task:     one action item becomes an issue or task (Linear, Jira, Asana).
 * - recap:    the meeting's summary, decisions and action items posted to a
 *             chat channel (Slack) or added to a page or database (Notion).
 * - followup: the host's follow-up email (services/meetingFollowUp.ts), sent
 *             by Cue itself, no connection needed.
 * - event:    the next meeting drafted as a tentative event on the host's
 *             Google Calendar, only ever after an explicit approve.
 */

export const CONNECTOR_TOOLS = ['linear', 'slack', 'jira', 'asana', 'notion', 'google-calendar'] as const;
export type ConnectorTool = (typeof CONNECTOR_TOOLS)[number];
export const isConnectorTool = (v: unknown): v is ConnectorTool => typeof v === 'string' && (CONNECTOR_TOOLS as readonly string[]).includes(v);

export type ActionKind = 'task' | 'recap' | 'followup' | 'event';
/** Where an action runs: a connected tool, or Cue itself. */
export type ActionTool = ConnectorTool | 'cue';

export interface ToolInfo {
  name: string;
  kind: Exclude<ActionKind, 'followup'>;
  /** Cue can act there today (OAuth, API calls, checks). */
  built: boolean;
  /** One line for Settings. */
  does: string;
  /** What a target is called there. */
  target: string;
  /** What one task is called there ("issue", "task"). */
  noun: string;
  /** The person picks the target in Settings (Slack picks on its own page; Calendar is always the primary calendar). */
  picker: boolean;
  /** Autopilot may run it. Never for the calendar: an event with other people on it always waits for the host. */
  autopilot: boolean;
}

export const TOOLS: Record<ConnectorTool, ToolInfo> = {
  linear: { name: 'Linear', kind: 'task', built: true, does: 'Turn action items into Linear issues in the team you pick.', target: 'Team', noun: 'issue', picker: true, autopilot: true },
  slack: { name: 'Slack', kind: 'recap', built: true, does: 'Post a meeting recap to the Slack channel you pick when connecting.', target: 'Channel', noun: 'post', picker: false, autopilot: true },
  jira: { name: 'Jira', kind: 'task', built: true, does: 'Turn action items into Jira issues in the project you pick.', target: 'Project', noun: 'issue', picker: true, autopilot: true },
  asana: { name: 'Asana', kind: 'task', built: true, does: 'Turn action items into Asana tasks in the project you pick.', target: 'Project', noun: 'task', picker: true, autopilot: true },
  notion: { name: 'Notion', kind: 'recap', built: true, does: 'Add the recap and action items to a Notion page or database you share with Cue.', target: 'Page', noun: 'page', picker: true, autopilot: true },
  'google-calendar': { name: 'Google Calendar', kind: 'event', built: true, does: 'Draft the next meeting as a tentative event on your calendar, after you approve it.', target: 'Calendar', noun: 'event', picker: false, autopilot: false },
};

export const TASK_TOOLS: readonly ConnectorTool[] = CONNECTOR_TOOLS.filter((t) => TOOLS[t].kind === 'task');
export const RECAP_TOOLS: readonly ConnectorTool[] = CONNECTOR_TOOLS.filter((t) => TOOLS[t].kind === 'recap');

/** The stable key of one proposal on one meeting for one person (the idempotency key). */
export function actionKey(kind: ActionKind, tool: ActionTool, itemId?: string): string {
  return kind === 'task' && itemId ? `task:${tool}:${itemId}` : `${kind}:${tool}`;
}

export function parseKey(key: string): { kind: ActionKind; tool: ActionTool; itemId?: string } | null {
  const m = /^(task|recap|followup|event):([a-z-]+)(?::(.{1,120}))?$/.exec(key);
  if (!m) return null;
  const kind = m[1] as ActionKind;
  const tool = m[2];
  if (tool !== 'cue' && !isConnectorTool(tool)) return null;
  if (kind === 'task' && !m[3]) return null;
  if (kind !== 'task' && m[3]) return null;
  return { kind, tool: tool as ActionTool, ...(m[3] ? { itemId: m[3] } : {}) };
}

export const toolName = (t: ActionTool): string => (t === 'cue' ? 'Cue' : TOOLS[t].name);
