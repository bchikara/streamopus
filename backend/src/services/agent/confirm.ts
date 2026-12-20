import { createHash, createHmac, timingSafeEqual } from 'crypto';
import mongoose from 'mongoose';
import { env } from '../../config/env';
import { AgentConfirmation, type IAgentConfirmation } from '../../models/AgentConfirmation';
import { logger } from '../../utils/logger';
import { applyApprovalEdits } from './approvalEdits';
import { loopbackApi, type InternalApi } from './internalApi';
import type { Confirmer } from './tools/catalog';

/**
 * The person's approval of a tier 3 action (agent-confirm-token). A tier 3
 * tool never runs from the model: it prepares a preview and the exact call,
 * and this file keeps both on the server with a hash binding user, run,
 * tool, input and call. The model learns only an id. The panel gets a
 * single-use token (HMAC of id, user and hash under the server secret; it is
 * never stored and never sent to the model). Only the person's own click
 * redeems it: `POST /api/agent/confirmations/:id/confirm {token}` behind
 * their sign-in and the cross-site check (middleware/origin.ts); an agent
 * sign-in cannot reach that route (utils/agentRoutes.ts). Redeeming claims
 * the row (pending -> running) in one conditional write, so a double click
 * acts once; the call carries a fixed Idempotency-Key and, for posts, a
 * fixed requestKey, so a retry after a lost answer never posts twice.
 */

export const CONFIRM_TTL_MS = 15 * 60_000;
/** How long a run and its approvals are kept (docs/legal/DATA_RETENTION.md). */
export const AGENT_KEEP_MS = 90 * 86_400_000;

type Id = mongoose.Types.ObjectId;

/** JSON with object keys sorted, so the same arguments always hash the same. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

export function argsHashOf(a: { userId: string; runId: string; tool: string; input: unknown; call: unknown }): string {
  return createHash('sha256').update(canonical({ u: a.userId, r: a.runId, t: a.tool, i: a.input, c: a.call })).digest('hex');
}

export function confirmToken(id: string, userId: string, argsHash: string): string {
  return createHmac('sha256', env.JWT_SECRET).update(`cue-agent-confirm\n${id}\n${userId}\n${argsHash}`).digest('base64url');
}

function tokenMatches(given: unknown, expected: string): boolean {
  if (typeof given !== 'string' || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export interface ConfirmationView {
  id: string; tool: string; summary: string; preview: Record<string, unknown>; status: string; expiresAt: string;
  /** Only while pending, only to the person: what their Approve click sends back. */
  token?: string;
  result?: { status: number; message?: string };
}

export function confirmationView(c: Pick<IAgentConfirmation, '_id' | 'tool' | 'summary' | 'preview' | 'status' | 'expiresAt' | 'userId' | 'argsHash' | 'result'>): ConfirmationView {
  const id = String(c._id);
  const open = c.status === 'pending' && c.expiresAt.getTime() > Date.now();
  return {
    id, tool: c.tool, summary: c.summary, preview: c.preview ?? {}, status: c.status === 'pending' && !open ? 'expired' : c.status, expiresAt: c.expiresAt.toISOString(),
    ...(open ? { token: confirmToken(id, String(c.userId), c.argsHash) } : {}), ...(c.result ? { result: c.result } : {}),
  };
}

/** The Confirmer a run uses: one pending row per prepared action. `onIssued` tells the run (a step and a progress event). */
export function mongoConfirmer(runId: string, onIssued?: (view: ConfirmationView) => void): Confirmer {
  return {
    async issue(ctx, tool, input, prepared) {
      const now = Date.now();
      const argsHash = argsHashOf({ userId: ctx.userId, runId, tool: tool.name, input, call: prepared.call });
      const row = await AgentConfirmation.create({
        userId: new mongoose.Types.ObjectId(ctx.userId), runId: new mongoose.Types.ObjectId(runId), tool: tool.name, summary: prepared.summary.slice(0, 300),
        preview: prepared.preview, input, call: prepared.call, argsHash, expiresAt: new Date(now + CONFIRM_TTL_MS), purgeAt: new Date(now + AGENT_KEEP_MS),
      });
      onIssued?.(confirmationView(row));
      return { confirmationId: String(row._id), expiresAt: row.expiresAt };
    },
  };
}

export class ConfirmError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

/** The body actually sent: a post gets a requestKey fixed by the approval, so even the posts table refuses a second post. */
/**
 * The body actually sent, the same for the call (execute) and the gate that
 * lets it through (confirmGate.ts): the prepared call, with the person's own
 * edits stored on the row at their click (approvalEdits.ts) applied on top.
 */
export function bodyOf(c: Pick<IAgentConfirmation, '_id' | 'call' | 'tool' | 'preview' | 'edits'>): Record<string, unknown> {
  const edited = applyApprovalEdits(c, c.edits);
  const body = edited.ok ? edited.body : c.call.body;
  return c.call.path === '/api/social/posts' ? { ...body, requestKey: `agentc${String(c._id)}` } : body;
}

async function loadOwn(userId: string, id: string): Promise<IAgentConfirmation> {
  const c = mongoose.Types.ObjectId.isValid(id) ? await AgentConfirmation.findOne({ _id: id, userId: new mongoose.Types.ObjectId(userId) }) : null;
  if (!c) throw new ConfirmError(404, 'not-found', 'That approval was not found.');
  return c;
}

/** Runs the approved call once and records how it went. A server error or no answer puts it back to pending (the same click can try again; the keys make it safe). */
async function execute(c: IAgentConfirmation, api: InternalApi): Promise<IAgentConfirmation> {
  let status = 0;
  let message: string | undefined;
  try {
    const a = await api.call('POST', c.call.path, { body: bodyOf(c), idempotencyKey: `agent-confirm-${String(c._id)}` });
    status = a.status;
    message = typeof a.body.message === 'string' ? a.body.message.slice(0, 200) : undefined;
  } catch (e) {
    logger.warn('Agent approval call got no answer', { id: String(c._id), error: (e as Error).name });
  }
  const retry = status === 0 || status >= 500;
  const next = retry ? 'pending' : status >= 200 && status < 300 ? 'done' : 'failed';
  const saved = await AgentConfirmation.findOneAndUpdate({ _id: c._id, status: 'running' }, { $set: { status: next, result: { status, ...(message ? { message } : {}) } } }, { new: true });
  return saved ?? c;
}

/**
 * `edits`: the person's own changes to a prepared post, sent with their click
 * (approvalEdits.ts: words and YouTube privacy only). Checked here, stored on
 * the row in the same write that claims it (`edits`, read by bodyOf), and
 * kept on its preview, so the record shows what was really scheduled.
 */
export async function redeemConfirmation(userId: string, id: string, token: unknown, apiFor: (userId: string, runId: string, confirmationId: string) => InternalApi = (u, r, c) => loopbackApi({ userId: u, runId: r, confirmationId: c }), edits?: unknown): Promise<IAgentConfirmation> {
  const c = await loadOwn(userId, id);
  if (!tokenMatches(token, confirmToken(String(c._id), userId, c.argsHash))) throw new ConfirmError(403, 'wrong-token', 'This approval link is not valid. Open the run again.');
  if (argsHashOf({ userId, runId: String(c.runId), tool: c.tool, input: c.input, call: c.call }) !== c.argsHash) throw new ConfirmError(409, 'changed', 'This approval changed since it was made and cannot be used.');
  if (c.status === 'pending' && c.expiresAt.getTime() <= Date.now()) {
    await AgentConfirmation.updateOne({ _id: c._id, status: 'pending' }, { $set: { status: 'expired' } });
    throw new ConfirmError(410, 'expired', 'This approval ran out. Ask Cue to prepare it again.');
  }
  const edited = applyApprovalEdits(c, edits);
  if (!edited.ok) throw new ConfirmError(400, 'edits', edited.message);
  const claimed = await AgentConfirmation.findOneAndUpdate({ _id: c._id, status: 'pending', expiresAt: { $gt: new Date() } }, { $set: { status: 'running', decidedAt: new Date(), ...(edited.changed ? { preview: edited.preview, edits } : { edits: null }) } }, { new: true });
  if (!claimed) throw new ConfirmError(409, 'decided', 'This was already decided.');
  // The call goes with a sign-in naming this approval (`agc`): only it opens the confirm-only route, and only while running (services/agent/confirmGate.ts).
  return execute(claimed, apiFor(userId, String(claimed.runId as Id), String(claimed._id)));
}

export async function declineConfirmation(userId: string, id: string): Promise<IAgentConfirmation> {
  await loadOwn(userId, id);
  const c = await AgentConfirmation.findOneAndUpdate({ _id: id, userId: new mongoose.Types.ObjectId(userId), status: 'pending' }, { $set: { status: 'declined', decidedAt: new Date() } }, { new: true });
  if (!c) throw new ConfirmError(409, 'decided', 'This was already decided.');
  return c;
}
