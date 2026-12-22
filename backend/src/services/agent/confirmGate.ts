import { canonicalPath } from '../../utils/routePath';
import mongoose from 'mongoose';
import { AgentConfirmation } from '../../models/AgentConfirmation';
import { agentMayCall, confirmOnlyRoute, isLoopback } from '../../utils/agentRoutes';
import { argsHashOf, bodyOf, canonical } from './confirm';

/**
 * Whether an agent sign-in (`agt`) holds for this request (middleware/authMiddleware.ts).
 * Beyond loopback and the route list, the confirm-only routes (posting,
 * approving a Publisher draft, sending a group of replies) take an agent sign-in only when it names the
 * approval the person just redeemed (`agc`) and that approval is, right now,
 * `running` for the same person and run, its stored hash still matches, and
 * this request is exactly its call (method, path and body). Defence in
 * depth: the catalog already never calls these routes from the model.
 *
 * 'signed-out' answers 401 like any bad sign-in; 'forbidden' answers 403.
 */

const pathOf = canonicalPath;

export type AgentGate = 'ok' | 'signed-out' | 'forbidden';

export async function agentGate(decoded: { userId: string; agt?: string; agc?: string }, req: { method: string; originalUrl: string; body?: unknown; socket?: { remoteAddress?: string } }): Promise<AgentGate> {
  if (!decoded.agt) return 'ok';
  if (!isLoopback(req.socket?.remoteAddress) || !agentMayCall(req.method, req.originalUrl)) return 'signed-out';
  const confirmOnly = confirmOnlyRoute(req.method, req.originalUrl);
  if (!decoded.agc) return confirmOnly ? 'forbidden' : 'ok';
  // An approval's sign-in is for its one call, never another route.
  if (!confirmOnly) return 'signed-out';
  if (![decoded.agc, decoded.agt, decoded.userId].every((v) => mongoose.Types.ObjectId.isValid(v))) return 'forbidden';
  const c = await AgentConfirmation.findOne({ _id: decoded.agc, userId: decoded.userId, runId: decoded.agt, status: 'running' });
  if (!c) return 'forbidden';
  if (argsHashOf({ userId: decoded.userId, runId: decoded.agt, tool: c.tool, input: c.input, call: c.call }) !== c.argsHash) return 'forbidden';
  if (c.call.method !== req.method.toUpperCase() || canonicalPath(c.call.path) !== pathOf(req.originalUrl)) return 'forbidden';
  if (canonical(req.body ?? null) !== canonical(bodyOf(c))) return 'forbidden';
  return 'ok';
}
