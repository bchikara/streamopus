/**
 * Team workspaces against a real local Mongo (services/workspaceAccess.ts,
 * services/workspaceMembers.ts): the personal workspace made on first use
 * (once, even when asked for at the same moment), a show from before
 * workspaces staying its maker's without any migration, the invite link's
 * life (withdrawn, wrong account, used once), the seat limit, roles reaching
 * the show (editor changes, viewer only looks), removal, transfer and leaving.
 *
 *   run:   npx tsx src/services/__checks__/workspace-access.check.ts
 *   needs: a local mongod on :27017 (a database of its own, utils/__checks__/checkDb). Mail goes to a
 *          throwaway outbox folder (EMAIL_MODE=outbox), never sent. Uses three
 *          throwaway users on example.test and removes everything it made.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-ws-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = outbox;
process.env.USAGE_ENFORCE = 'true';

import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

/** The error a call throws (status and code), or null when it worked. */
async function refusal(p: Promise<unknown>): Promise<{ status: number; code?: string } | null> {
  try { await p; return null; } catch (e) { return { status: (e as { status?: number }).status ?? 500, code: (e as { code?: string }).code }; }
}

const tokenOf = (link: string): string => link.split('/team-invite/')[1] ?? '';

type Mods = {
  access: typeof import('../workspaceAccess');
  members: typeof import('../workspaceMembers');
};

async function personalAndLegacy(m: Mods, ana: string, ben: string, legacyId: string): Promise<void> {
  const [a, b, c] = await Promise.all([m.access.personalWorkspace(ana), m.access.personalWorkspace(ana), m.access.personalWorkspace(ana)]);
  check(String(a._id) === String(b._id) && String(b._id) === String(c._id), 'personal workspace made once when asked for at the same moment');
  const { Workspace } = await import('../../models/Workspace');
  check(await Workspace.countDocuments({ personalOf: ana }) === 1, 'exactly one personal workspace row');
  const scope = await m.access.workspaceScope(ana);
  check(scope.role === 'owner' && String(scope.ws._id) === String(a._id), 'with nothing picked, the app shows your own workspace');
  const { Project } = await import('../../models/Project');
  const listed = await Project.find(scope.filter).distinct('_id');
  check(listed.map(String).includes(legacyId), 'a show from before workspaces lists in its maker\'s workspace');
  check(await m.access.canInProject(ana, legacyId, 'edit'), 'its maker still changes it');
  check(!(await m.access.canInProject(ben, legacyId, 'view')), 'someone else cannot even see it');
  const untouched = await Project.findById(legacyId).lean<{ workspaceId?: unknown }>();
  check(untouched?.workspaceId === undefined, 'nothing was migrated: the old show still has no workspace');
}

async function inviteFlow(m: Mods, ana: string, ben: string, cat: string, teamId: string): Promise<void> {
  const first = await m.members.inviteMember(teamId, ana, 'Ben.WS@example.test', 'editor');
  const mail = fs.readdirSync(outbox).map((f) => JSON.parse(fs.readFileSync(path.join(outbox, f), 'utf8')) as { to: string; text: string });
  check(mail.some((x) => x.to === 'ben.ws@example.test' && x.text.includes(first.link)), 'the invite is emailed (outbox) with its link');
  await m.members.revokeInvite(teamId, ana, first.invite.id);
  check((await refusal(m.members.acceptInvite(tokenOf(first.link), ben)))?.status === 410, 'a withdrawn link no longer works');

  const second = await m.members.inviteMember(teamId, ana, 'ben.ws@example.test', 'editor');
  check((await refusal(m.members.acceptInvite(tokenOf(second.link), cat)))?.status === 403, 'another account cannot take it');
  check((await refusal(m.members.inviteMember(teamId, ben, 'x@example.test', 'viewer')))?.status === 404, 'a non-member cannot invite');
  const joined = await m.members.acceptInvite(tokenOf(second.link), ben);
  check(joined.workspaceId === teamId, 'the invited account joins');
  check((await refusal(m.members.acceptInvite(tokenOf(second.link), ben)))?.status === 410, 'the link works once');
  check(String((await m.access.currentWorkspace(ben)).ws._id) === teamId, 'joining switches the new member to the team');
  check((await refusal(m.members.inviteMember(teamId, ana, 'ben.ws@example.test', 'viewer')))?.status === 409, 'inviting a member again is refused');
  check((await refusal(m.members.inviteMember(teamId, ben, 'y@example.test', 'viewer')))?.status === 403, 'an editor cannot invite');
}

async function seatsAndRoles(m: Mods, ana: string, ben: string, teamId: string, teamShow: string, legacyId: string): Promise<void> {
  const full = await refusal(m.members.inviteMember(teamId, ana, 'cat.ws@example.test', 'viewer'));
  check(full?.status === 402 && full.code === 'SEATS_FULL', 'free plan: a second teammate is refused (enforced)', full);
  check(await m.access.canInProject(ben, teamShow, 'edit'), 'an editor changes the team\'s show');
  check(!(await m.access.canInProject(ben, legacyId, 'view')), 'membership of a team does not open the owner\'s personal shows');
  await m.members.changeRole(teamId, ana, ben, 'viewer');
  check(await m.access.canInProject(ben, teamShow, 'view'), 'a viewer sees the show');
  const asViewer = await m.access.projectAccess(ben, teamShow, 'edit');
  check(!asViewer.ok && asViewer.status === 403, 'a viewer may not change it (403, not 404)');
  const scope = await m.access.workspaceScope(ben);
  check(scope.role === 'viewer', 'the viewer\'s current workspace says so (create endpoints refuse)');
  const { Project } = await import('../../models/Project');
  check((await Project.find(scope.filter).distinct('_id')).map(String).includes(teamShow), 'the team\'s show lists for the viewer');
}

async function leaveAndTransfer(m: Mods, ana: string, ben: string, cat: string, teamId: string, teamShow: string): Promise<void> {
  const User = (await import('../../models/User')).default;
  await User.updateOne({ _id: ana }, { $set: { plan: 'pro' } });
  const catInvite = await m.members.inviteMember(teamId, ana, 'cat.ws@example.test', 'admin');
  check(!catInvite.seatsFull, 'on Pro there is room');
  await m.members.acceptInvite(tokenOf(catInvite.link), cat);
  await m.members.removeMember(teamId, ana, ben);
  check(!(await m.access.canInProject(ben, teamShow, 'view')), 'a removed member loses access at once');
  check(String((await m.access.currentWorkspace(ben)).ws.personalOf) === ben, 'the removed member is back in their own workspace');
  check((await refusal(m.members.leaveWorkspace(teamId, ana)))?.status === 400, 'the owner cannot leave without transferring');
  check((await refusal(m.members.transferOwnership(teamId, cat, ana)))?.status === 403, 'an admin cannot transfer');
  await m.members.transferOwnership(teamId, ana, cat);
  const after = await m.access.loadWorkspace(teamId);
  check(String(after?.ownerId) === cat && m.access.roleIn(after!, ana) === 'admin', 'ownership moves; the old owner stays as admin');
  await m.members.leaveWorkspace(teamId, ana);
  check(!(await m.access.canInProject(ana, teamShow, 'view')), 'after leaving, the team\'s show is gone for them');
  const own = await m.access.personalWorkspace(ana);
  check((await refusal(m.members.leaveWorkspace(String(own._id), ana)))?.status === 400, 'nobody leaves their own workspace');
}

async function main(): Promise<void> {
  await openCheckDb('workspace-access');
  const { Workspace, WorkspaceInvite } = await import('../../models/Workspace');
  await Promise.all([Workspace.init(), WorkspaceInvite.init()]);
  const User = (await import('../../models/User')).default;
  const { Project } = await import('../../models/Project');
  const m: Mods = { access: await import('../workspaceAccess'), members: await import('../workspaceMembers') };

  // Creator: one teammate, the seat limit Free had (no free plan since 2026-12-19).
  const mk = (name: string, email: string) => User.create({ name, email, provider: 'local', emailVerified: true, plan: 'creator' });
  const [anaU, benU, catU] = await Promise.all([mk('Ana Check', 'ana.ws@example.test'), mk('Ben Check', 'ben.ws@example.test'), mk('Cat Check', 'cat.ws@example.test')]);
  const [ana, ben, cat] = [String(anaU._id), String(benU._id), String(catU._id)];
  const ids = [anaU._id, benU._id, catU._id];
  try {
    const legacy = await Project.create({ userId: anaU._id, name: 'Old show' });
    await personalAndLegacy(m, ana, ben, String(legacy._id));
    const team = await m.members.createTeam(ana, 'Check team');
    const teamId = String(team._id);
    const scope = await m.access.workspaceScope(ana);
    check(String(scope.ws._id) === teamId, 'a new team becomes the current workspace');
    const show = await Project.create({ ...scope.fields, name: 'Team show' });
    await inviteFlow(m, ana, ben, cat, teamId);
    await seatsAndRoles(m, ana, ben, teamId, String(show._id), String(legacy._id));
    await leaveAndTransfer(m, ana, ben, cat, teamId, String(show._id));
  } finally {
    const spaces = await Workspace.find({ $or: [{ ownerId: { $in: ids } }, { personalOf: { $in: ids } }, { 'members.userId': { $in: ids } }] }).distinct('_id');
    await Promise.all([
      Project.deleteMany({ userId: { $in: ids } }),
      WorkspaceInvite.deleteMany({ workspaceId: { $in: spaces } }),
      Workspace.deleteMany({ _id: { $in: spaces } }),
      User.deleteMany({ _id: { $in: ids } }),
    ]);
    fs.rmSync(outbox, { recursive: true, force: true });
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
