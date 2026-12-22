import { dropDomainsOf } from './customDomains/admin';
import { WITH_TRASHED } from '../models/trash';
import mongoose from 'mongoose';
import { purgeSsoOf } from './sso/admin';
import { purgeScimOf } from './scim/tokens';
import { deleteVoicesOfWorkspaces } from './voiceClone/voices';
import { personalOfFilter, Workspace, WorkspaceInvite } from '../models/Workspace';
import { Edit, Export, Project } from '../models/Project';
import Setup from '../models/Setup';
import Brand from '../models/Brand';
import Template from '../models/Template';
import { EditTemplate } from '../models/EditTemplate';
import { ShowPack } from '../models/ShowPack';
import { deletePacksOfWorkspaces } from './packs/managePacks';
import { QuoteCard } from '../models/QuoteCard';
import type { WorkspaceRole } from '../utils/workspaceRoles';
import { logger } from '../utils/logger';
import { purgeActivityOf } from './activity';
import { MeetingPolicyAudit } from '../models/MeetingPolicyAudit';
import { PostingSchedule } from '../models/PostingSchedule';
import { deletePublisherOfWorkspaces } from './publisher/privacy';
import { deleteMetricsOf } from './social/metrics/cleanup';
import { deleteAudienceOf } from './social/audience/audience';
import { deleteCompetitorsOf } from './social/competitors/competitors';
import { deleteDeveloperOfWorkspaces } from './developer/privacy';
import { dropGuestsOf } from './access/guests';
import { dropSlackAlertsOf } from './collabSlack';
import { dropRequestsOf } from './access/requests';

/**
 * Before an account is deleted (services/accountDeletion.ts): what it made in
 * other people's teams stays with those teams, and a team it owns passes to
 * its longest-standing admin (else editor, else viewer). A team with nobody
 * else in it goes with the account. Afterwards the account's own documents
 * are deleted by maker as before.
 */

type Id = mongoose.Types.ObjectId;
interface WsRow { _id: Id; ownerId: Id; personalOf?: Id; members: Array<{ userId: Id; role: WorkspaceRole; joinedAt: Date }> }

const ORDER: WorkspaceRole[] = ['admin', 'editor', 'viewer'];

/** Who takes over a team when its owner leaves for good, or null when nobody else is in it. */
export function successorOf(ws: Pick<WsRow, 'members'>, leaving: string): Id | null {
  const others = ws.members.filter((m) => String(m.userId) !== leaving);
  for (const role of ORDER) {
    const next = others.filter((m) => m.role === role).sort((a, b) => new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime())[0];
    if (next) return next.userId;
  }
  return null;
}

async function handOver(ws: WsRow, uid: Id): Promise<boolean> {
  const next = successorOf(ws, String(uid));
  if (!next) return false;
  const members = ws.members.filter((m) => String(m.userId) !== String(uid)).map((m) => (String(m.userId) === String(next) ? { ...m, role: 'owner' as WorkspaceRole } : m));
  await Workspace.updateOne({ _id: ws._id }, { $set: { ownerId: next, members } });
  return true;
}

/** Documents this account made in a team move to the team's owner, so deleting the account leaves the team's work. */
async function keepTeamWork(uid: Id): Promise<void> {
  const teams = await Workspace.find({ personalOf: { $exists: false }, ownerId: { $ne: uid }, $or: [{ 'members.userId': uid }, { _id: { $in: await Project.distinct('workspaceId', { userId: uid, workspaceId: { $ne: null } }).setOptions(WITH_TRASHED) } }] })
    .select('ownerId').lean<Array<{ _id: Id; ownerId: Id }>>();
  for (const t of teams) {
    const mine = { userId: uid, workspaceId: t._id };
    const shows = await Project.find(mine).setOptions(WITH_TRASHED).distinct('_id');
    await Promise.all([
      Project.updateMany(mine, { $set: { userId: t.ownerId } }),
      Setup.updateMany(mine, { $set: { userId: t.ownerId } }),
      Brand.updateMany(mine, { $set: { userId: t.ownerId } }),
      // Templates shared with the team stay in its library (collab-templates).
      Template.updateMany(mine, { $set: { userId: t.ownerId } }),
      EditTemplate.updateMany(mine, { $set: { userId: t.ownerId } }),
      ShowPack.updateMany(mine, { $set: { userId: t.ownerId } }),
      Edit.updateMany({ projectId: { $in: shows }, userId: uid }, { $set: { userId: t.ownerId } }),
      Export.updateMany({ projectId: { $in: shows }, userId: uid }, { $set: { userId: t.ownerId } }),
      QuoteCard.updateMany({ projectId: { $in: shows }, userId: uid }, { $set: { userId: t.ownerId } }),
    ]);
  }
}

export async function releaseWorkspaces(userId: string): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return;
  const uid = new mongoose.Types.ObjectId(userId);
  const owned = await Workspace.find({ ownerId: uid, personalOf: { $exists: false } }).lean<WsRow[]>();
  const alone: Id[] = [];
  for (const ws of owned) if (!(await handOver(ws, uid))) alone.push(ws._id);
  await keepTeamWork(uid);
  const gone = await Workspace.find({ $or: [personalOfFilter(uid), { _id: { $in: alone } }] }).distinct('_id') as Id[];
  await Promise.all([
    purgeActivityOf(gone),
    // Single sign-on: connection, domains, linked identities.
    purgeSsoOf(gone),
    // Custom domains stop answering at once (services/customDomains/admin.ts).
    dropDomainsOf({ $in: gone }),
    purgeScimOf(gone),
    MeetingPolicyAudit.deleteMany({ workspaceId: { $in: gone } }),
    PostingSchedule.deleteMany({ workspaceId: { $in: gone } }),
    Template.deleteMany({ workspaceId: { $in: gone } }),
    EditTemplate.deleteMany({ workspaceId: { $in: gone } }),
    deletePublisherOfWorkspaces(gone),
    // Slack alerts of a removed workspace.
    dropSlackAlertsOf(gone),
    // Guests on its shows and requests to see them.
    ...gone.map((w) => dropGuestsOf({ workspaceId: w })),
    ...gone.map((w) => dropRequestsOf({ workspaceId: w })),
    // Post results of a removed workspace go with it.
    deleteMetricsOf({ workspaceIds: gone }),
    // Audience details and followed channels go with the workspace.
    deleteAudienceOf({ workspaceIds: gone }),
    deleteCompetitorsOf({ workspaceIds: gone }),
    // API keys, webhook endpoints and their delivery logs go with the workspace.
    deleteDeveloperOfWorkspaces(gone),
    // Imported show packs (rows, files in storage, takedowns) go with the workspace.
    deletePacksOfWorkspaces(gone),
    // Voice clones and their consent recordings go with the workspace.
    deleteVoicesOfWorkspaces(gone),
    Workspace.updateMany({ 'members.userId': uid }, { $pull: { members: { userId: uid } } }),
    Workspace.deleteMany({ $or: [personalOfFilter(uid), { _id: { $in: alone } }] }),
    WorkspaceInvite.deleteMany({ $or: [{ invitedBy: uid }, { workspaceId: { $in: alone } }] }),
  ]);
  logger.info('Workspaces released for account deletion', { handedOver: owned.length - alone.length, removed: alone.length });
}
