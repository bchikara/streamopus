import mongoose from 'mongoose';
import { Workspace } from '../models/Workspace';
import { TwoFactor } from '../models/TwoFactor';
import type { WorkspaceRole } from '../utils/workspaceRoles';
import type { WorkspaceLean } from './workspaceAccess';
import { recordActivity } from './activity';
import { twoStepOn } from './twoStep/enrolled';
import { releaseWorkspacePosts } from './approvals/postGate';

/**
 * Team rules (Settings > Team, owners and admins), stored on
 * Workspace.settings:
 * - requireApproval: exports download only once approved.
 * - requirePostApproval: social posts go out only once approved (approvals/postGate.ts); turning it off releases held posts.
 * - requireTwoStep: "Require two-step for all members" (GitHub's and Slack's
 *   org rule): members without it cannot open the workspace's work until they
 *   turn it on (services/workspaceAccess.ts asks services/twoStep/enrolled.ts).
 *   The person turning it on must have it on first, so they never lock
 *   themselves out.
 * - askAfterSocial: members with two-step also give a code after Google/GitHub sign-in.
 */

export interface TeamRules { requireApproval: boolean; requirePostApproval: boolean; requireTwoStep: boolean; askAfterSocial: boolean }
const KEYS = ['requireApproval', 'requirePostApproval', 'requireTwoStep', 'askAfterSocial'] as const;

export class TeamRuleError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

export const rulesOf = (ws: Pick<WorkspaceLean, 'settings'>): TeamRules => ({
  requireApproval: Boolean(ws.settings?.requireApproval),
  requirePostApproval: Boolean(ws.settings?.requirePostApproval),
  requireTwoStep: Boolean(ws.settings?.requireTwoStep),
  askAfterSocial: Boolean(ws.settings?.askAfterSocial),
});

const WORDS: Record<(typeof KEYS)[number], [string, string]> = {
  requireApproval: ['Approval required before downloading', 'Approval no longer required'],
  requirePostApproval: ['Approval required before posting', 'Posts no longer need approval'],
  requireTwoStep: ['Two-step sign-in required for all members', 'Two-step sign-in no longer required'],
  askAfterSocial: ['Members with two-step give a code after Google or GitHub sign-in', 'No code after Google or GitHub sign-in'],
};

export async function setTeamRules(ws: WorkspaceLean, role: WorkspaceRole, userId: string, body: unknown): Promise<TeamRules> {
  if (role !== 'owner' && role !== 'admin') throw new TeamRuleError(403, 'Only the owner and admins can change team rules.');
  const raw = (body ?? {}) as Record<string, unknown>;
  const set: Partial<TeamRules> = {};
  for (const k of KEYS) {
    if (raw[k] === undefined) continue;
    if (typeof raw[k] !== 'boolean') throw new TeamRuleError(400, 'Each team rule is on or off.');
    set[k] = raw[k] as boolean;
  }
  if (!Object.keys(set).length) throw new TeamRuleError(400, 'Say which rule to change.');
  if (set.requireTwoStep && !ws.settings?.requireTwoStep && !(await twoStepOn(userId))) {
    throw new TeamRuleError(409, 'Turn on two-step sign-in for yourself first (Settings > Sign-in & security).', 'two-step-first');
  }
  await Workspace.updateOne({ _id: ws._id }, { $set: Object.fromEntries(Object.entries(set).map(([k, v]) => [`settings.${k}`, v])) });
  for (const [k, v] of Object.entries(set) as Array<[(typeof KEYS)[number], boolean]>) {
    if (Boolean(ws.settings?.[k]) === v) continue;
    if (k === 'requirePostApproval' && !v) await releaseWorkspacePosts(ws._id);
    void recordActivity({ actorId: userId, action: 'workspace.settings', target: { kind: 'workspace', id: ws._id, name: ws.name }, where: { workspaceId: ws._id }, detail: WORDS[k][v ? 0 : 1] });
  }
  return { ...rulesOf(ws), ...set };
}

/** Members without two-step sign-in (owners and admins see who, to follow up). */
export async function membersWithoutTwoStep(ws: Pick<WorkspaceLean, 'members'>): Promise<string[]> {
  const ids = ws.members.map((m) => m.userId as mongoose.Types.ObjectId);
  const on = await TwoFactor.find({ userId: { $in: ids }, enabledAt: { $ne: null } }).select('userId').lean<Array<{ userId: mongoose.Types.ObjectId }>>();
  const have = new Set(on.map((r) => String(r.userId)));
  return ids.map(String).filter((id) => !have.has(id));
}
