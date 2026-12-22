import { api, type ApiResponse } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';

/**
 * REST for "Ask Cue", the in-app agent (backend routes/askCueRoutes.ts,
 * services/agent/). Everything is behind the person's own sign-in. The
 * approval token comes only from GET /runs/:id (never from the live events)
 * and goes back only with the person's own Approve click.
 */

export type RunStatus = 'running' | 'done' | 'stopped' | 'timeout' | 'limit' | 'budget' | 'refused' | 'failed';

export interface AgentUsage {
  tasksAllowed: number; tasksUsed: number; tasksLeft: number; dailyCap: number; usedToday: number;
  aiPoolLeftUsd: number; estimateUsd: number; enforced: boolean; readOnly: boolean; plan: string;
}

export interface RunStep { at: string; kind: 'tool' | 'text' | 'approval'; tool?: string; tier?: number; ok?: boolean; ms?: number; confirmationId?: string; text?: string }
/** `fromStoppedRun`: the task was stopped or ran out of time, so nothing from it can be approved. */
export interface RunDraft { id: string; clipId: string; accountId: string; platform: string; fields: Record<string, unknown>; fromStoppedRun?: boolean }
export type ApprovalStatus = 'pending' | 'running' | 'done' | 'failed' | 'declined' | 'expired';
export interface Approval {
  id: string; tool: string; summary: string; preview: Record<string, unknown>; status: ApprovalStatus; expiresAt: string;
  token?: string; result?: { status: number; message?: string };
}

export interface AgentRun {
  id: string; status: RunStatus; task: string; steps: RunStep[]; drafts: RunDraft[]; approvals: Approval[];
  turns: number; toolCalls: number; costUsd: number; estimateUsd: number; counted: boolean;
  finalText: string; reason?: string; startedAt: string; endedAt: string | null;
}

export interface RunSummary { id: string; status: RunStatus; task: string; toolCalls: number; costUsd: number; counted: boolean; startedAt: string; endedAt: string | null }

/** Why a start was refused, by the server's code (503 ai-unavailable, 409 busy, 402 read-only|plan-feature|agent-limit|agent-daily|ai-limit). */
export type StartRefusal = 'ai-unavailable' | 'busy' | 'read-only' | 'plan-feature' | 'agent-limit' | 'agent-daily' | 'ai-limit' | 'task' | 'offline' | 'other';

export type Out<T> = { ok: true; value: T } | { ok: false; status: number; code?: string; message: string };

type Reply<T> = ApiResponse<unknown> & Partial<T>;

function out<T, K extends string>(r: Reply<Record<K, T>>, key: K, fallback: string): Out<T> {
  const v = r[key] as T | undefined;
  if (r.success !== false && v !== undefined) return { ok: true, value: v };
  return { ok: false, status: r.status ?? 0, code: r.code, message: r.message || fallback };
}

export async function getAgentUsage(): Promise<Out<{ usage: AgentUsage; available: boolean }>> {
  const r = (await api.get('/api/agent/usage')) as Reply<{ usage: AgentUsage; available: boolean }>;
  if (r.success !== false && r.usage) return { ok: true, value: { usage: r.usage, available: r.available !== false } };
  return { ok: false, status: r.status ?? 0, code: r.code, message: r.message || 'Could not load Ask Cue.' };
}

export async function startAgentRun(task: string): Promise<Out<AgentRun>> {
  return out((await api.post('/api/agent/runs', { task })) as Reply<{ run: AgentRun }>, 'run', 'Could not start the task.');
}

export async function getAgentRun(id: string): Promise<Out<AgentRun>> {
  return out((await api.get(`/api/agent/runs/${encodeURIComponent(id)}`)) as Reply<{ run: AgentRun }>, 'run', 'Could not load the task.');
}

export async function listAgentRuns(limit = 20): Promise<Out<RunSummary[]>> {
  return out((await api.get(`/api/agent/runs?limit=${limit}`)) as Reply<{ runs: RunSummary[] }>, 'runs', 'Could not load your tasks.');
}

export async function stopAgentRun(id: string): Promise<Out<AgentRun>> {
  return out((await api.post(`/api/agent/runs/${encodeURIComponent(id)}/stop`)) as Reply<{ run: AgentRun }>, 'run', 'Could not stop the task.');
}

/** The person's Approve. `edits`: their own word or YouTube privacy changes (backend services/agent/approvalEdits.ts). 502 = nothing happened yet, safe to press again. */
export async function confirmApproval(id: string, token: string, edits?: Record<string, unknown>): Promise<Out<Approval>> {
  const body = edits && Object.keys(edits).length ? { token, edits } : { token };
  return out((await api.post(`/api/agent/confirmations/${encodeURIComponent(id)}/confirm`, body)) as Reply<{ confirmation: Approval }>, 'confirmation', 'It did not go through.');
}

export async function declineApproval(id: string): Promise<Out<Approval>> {
  return out((await api.post(`/api/agent/confirmations/${encodeURIComponent(id)}/decline`)) as Reply<{ confirmation: Approval }>, 'confirmation', 'Could not decline it.');
}

/** Live progress (server-sent events). Each event only says something changed; the run itself is read again with GET (the tokens come only from there). */
export function watchAgentRun(id: string, onChange: (kind: string) => void): () => void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') return () => undefined;
  const es = new EventSource(`${API_BASE_URL}/api/agent/runs/${encodeURIComponent(id)}/events`, { withCredentials: true });
  for (const kind of ['step', 'tool_started', 'usage', 'end']) es.addEventListener(kind, () => onChange(kind));
  es.addEventListener('end', () => es.close());
  // A dropped stream is fine: the panel also reads the run every few seconds while it runs.
  es.onerror = () => es.close();
  return () => es.close();
}
