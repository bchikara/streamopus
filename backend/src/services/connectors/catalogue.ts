/**
 * What the meeting agent can do and where (tracker mtg-agent-actions). Pure,
 * so the frontend mirrors it and the checks read it without a database.
 *
 * Tools are the places an action lands. `built` says whether Cue has the
 * code to act there today; a tool that is built but has no OAuth app keys on
 * this server is "not set up" (config.ts) and says so, never faked. Kinds are
 * what an action does:
 *
 * - task:     one action item becomes an issue or task (Linear today; Jira,
 *             Asana and Notion are listed and not built yet).
 * - recap:    the meeting's summary, decisions and action items posted to a
 *             chat channel (Slack).
 * - followup: the host's follow-up email (services/meetingFollowUp.ts), sent
 *             by Cue itself, no connection needed.
 * - event:    a calendar hold for the next meeting (Google Calendar, not built
 *             yet; the .ics export covers it meanwhile).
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
}

export const TOOLS: Record<ConnectorTool, ToolInfo> = {
  linear: { name: 'Linear', kind: 'task', built: true, does: 'Turn action items into Linear issues in the team you pick.', target: 'Team' },
  slack: { name: 'Slack', kind: 'recap', built: true, does: 'Post a meeting recap to the Slack channel you pick when connecting.', target: 'Channel' },
  jira: { name: 'Jira', kind: 'task', built: false, does: 'Turn action items into Jira issues.', target: 'Project' },
  asana: { name: 'Asana', kind: 'task', built: false, does: 'Turn action items into Asana tasks.', target: 'Project' },
  notion: { name: 'Notion', kind: 'task', built: false, does: 'Add action items to a Notion database.', target: 'Database' },
  'google-calendar': { name: 'Google Calendar', kind: 'event', built: false, does: 'Hold time for the next meeting on your calendar.', target: 'Calendar' },
};

export const TASK_TOOLS: readonly ConnectorTool[] = CONNECTOR_TOOLS.filter((t) => TOOLS[t].kind === 'task');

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
