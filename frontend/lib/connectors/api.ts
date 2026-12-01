import { api } from '@/lib/api';
import type { LogView, Need, Proposal, Target, ToolView } from './tools';

/** REST for connected tools (/api/connectors) and a meeting's agent proposals (/api/meetings/:id/agent). */

export type Result<T> = { ok: true; value: T } | { ok: false; message: string; code?: string };
type Reply = { success?: boolean; message?: string; code?: string; status?: number } & Record<string, unknown>;

function wrap<T>(r: Reply, pick: (r: Reply) => T | undefined, fallback: string): Result<T> {
  const v = r.success ? pick(r) : undefined;
  if (v !== undefined) return { ok: true, value: v };
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code };
}

export async function getTools(): Promise<Result<{ tools: ToolView[]; log: LogView[] }>> {
  const r = (await api.get('/api/connectors')) as unknown as Reply;
  return wrap(r, (x) => (Array.isArray(x.tools) ? { tools: x.tools as ToolView[], log: Array.isArray(x.log) ? (x.log as LogView[]) : [] } : undefined), 'Could not load connected tools.');
}

/** Starts a connect; `back` is 'settings' or 'meeting:<id>'. The browser then goes to the returned address. */
export async function connectTool(tool: string, back: string): Promise<Result<string>> {
  const r = (await api.post(`/api/connectors/${tool}/connect`, { back })) as unknown as Reply;
  return wrap(r, (x) => (typeof x.url === 'string' ? x.url : undefined), 'Could not start connecting.');
}

export async function patchTool(tool: string, patch: { targetId?: string; autopilot?: boolean }): Promise<Result<ToolView[]>> {
  const r = (await api.patch(`/api/connectors/${tool}`, patch)) as unknown as Reply;
  return wrap(r, (x) => (Array.isArray(x.tools) ? (x.tools as ToolView[]) : undefined), 'That did not save. Try again.');
}

export async function disconnectTool(tool: string): Promise<Result<true>> {
  const r = (await api.delete(`/api/connectors/${tool}`)) as unknown as Reply;
  return wrap(r, () => true, 'Could not disconnect. Try again.');
}

/** Where actions can land in one tool: Linear teams, Jira projects, Asana projects, Notion pages and databases. */
export async function getTargets(tool: string): Promise<Result<Target[]>> {
  const r = (await api.get(`/api/connectors/${tool}/targets`)) as unknown as Reply;
  return wrap(r, (x) => (Array.isArray(x.targets) ? (x.targets as Target[]) : undefined), 'Could not load the list from the tool.');
}

export interface AgentReply { proposals: Proposal[]; needs: Need[] }

export const pickAgent = (b: Record<string, unknown>): AgentReply | null => (Array.isArray(b.proposals) ? { proposals: b.proposals as Proposal[], needs: Array.isArray(b.needs) ? (b.needs as Need[]) : [] } : null);

export async function runProposal(meetingId: string, key: string, title?: string): Promise<Result<Proposal>> {
  const r = (await api.post(`/api/meetings/${meetingId}/agent/run`, title === undefined ? { key } : { key, title })) as unknown as Reply;
  return wrap(r, (x) => (x.proposal ? (x.proposal as Proposal) : undefined), 'That did not go through. Try again.');
}

export async function skipProposal(meetingId: string, key: string, skip: boolean): Promise<Result<AgentReply>> {
  const r = (await api.post(`/api/meetings/${meetingId}/agent/skip`, { key, skip })) as unknown as Reply;
  return wrap(r, (x) => pickAgent(x) ?? undefined, 'That did not go through. Try again.');
}
