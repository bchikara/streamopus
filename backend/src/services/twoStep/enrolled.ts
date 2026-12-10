import mongoose from 'mongoose';
import { TwoFactor } from '../../models/TwoFactor';
import { Workspace } from '../../models/Workspace';

/**
 * Whether an account has two-step on, cached 30 s per process (the workspace
 * rule "Require two-step for all members" asks on every team read, like
 * services/tokenVersion.ts). This process forgets at once on a change;
 * another instance may take up to 30 s.
 */

const TTL_MS = 30_000;
const cache = new Map<string, { on: boolean; at: number }>();

export async function twoStepOn(userId: string): Promise<boolean> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.on;
  const on = mongoose.Types.ObjectId.isValid(userId)
    ? Boolean(await TwoFactor.exists({ userId: new mongoose.Types.ObjectId(userId), enabledAt: { $ne: null } }))
    : false;
  if (cache.size > 20_000) cache.clear();
  cache.set(userId, { on, at: Date.now() });
  return on;
}

export function forgetTwoStep(userId: string): void {
  cache.delete(userId);
}

/**
 * The workspace rule in force for this person in that workspace: blocked when
 * it requires two-step and they have none. Their own personal workspace never
 * blocks its owner.
 */
export async function blockedByTwoStepRule(ws: { settings?: { requireTwoStep?: boolean } | null; personalOf?: unknown }, userId: string): Promise<boolean> {
  if (!ws.settings?.requireTwoStep) return false;
  if (ws.personalOf && String(ws.personalOf) === String(userId)) return false;
  return !(await twoStepOn(userId));
}

export interface RuleWorkspace { id: string; name: string }

/** Workspaces this person belongs to that require two-step (for the banner and Settings). */
export async function workspacesRequiring(userId: string): Promise<RuleWorkspace[]> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return [];
  const uid = new mongoose.Types.ObjectId(userId);
  const rows = await Workspace.find({ 'members.userId': uid, 'settings.requireTwoStep': true, personalOf: { $ne: uid } }).select('name').lean<Array<{ _id: mongoose.Types.ObjectId; name: string }>>();
  return rows.map((w) => ({ id: String(w._id), name: w.name }));
}

/** Whether any of this person's workspaces asks for a code after Google/GitHub sign-in too. */
export async function workspaceAsksAfterSocial(userId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return false;
  return Boolean(await Workspace.exists({ 'members.userId': new mongoose.Types.ObjectId(userId), 'settings.askAfterSocial': true }));
}
