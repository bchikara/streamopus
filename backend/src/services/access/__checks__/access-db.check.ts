/**
 * Show guests and "Request access" against a real local Mongo
 * (services/access/guests.ts, requests.ts; services/workspaceAccess.ts
 * projectAccess; middleware/planGate.ts guest AI gate): a commenter guest
 * opens and comments on the one show and nothing else in the workspace
 * (another show is 404, lists stay theirs), cannot edit; an editor guest
 * edits that show, takes a seat, and only owners and admins add one; guests
 * never pass the AI gate; an address-only invite is claimed by that address
 * signing in verified; ended and removed guests lose access; requests are
 * never a probe, reach owners and admins once, and are answered with a role.
 *
 *   run:   npx tsx src/services/access/__checks__/access-db.check.ts
 *   needs: CHECK_MONGO_URI (its own database). Mail goes to a throwaway outbox.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-access-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = outbox;

import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
async function refusal(p: Promise<unknown>): Promise<number | null> {
  try { await p; return null; } catch (e) { return (e as { status?: number }).status ?? 500; }
}
type Id = mongoose.Types.ObjectId;

/** Runs the AI gate as a route would; answers the status it sent, or 0 when it let the request through. */
async function aiGate(userId: string, recordingId: string): Promise<number> {
  const { requireActive } = await import('../../../middleware/planGate');
  const { PAYER } = await import('../../billing/payers');
  let status = 0;
  const req = { user: { userId }, params: { id: recordingId }, body: {} } as unknown as Request;
  const res = { status: (s: number) => { status = s; return { json: () => undefined }; } } as unknown as Response;
  await requireActive('ai', PAYER.recordingParam)(req, res, () => undefined);
  return status;
}

interface World { own: string; adm: string; ed: string; gus: string; out: string; ws: Id; show: Id; other: Id; take: Id; otherTake: Id }

async function guests(w: World): Promise<void> {
  const g = await import('../guests');
  const acc = await import('../../workspaceAccess');
  const { seatState } = await import('../../workspaceMembers');
  const { ShowGuest } = await import('../../../models/ShowGuest');
  check((await acc.projectAccess(w.gus, w.show, 'view')).ok === false, 'before sharing, the outsider cannot see the show');
  check((await refusal(g.addGuest(w.ed, w.show, { email: 'gus.ac@example.test', role: 'editor' }))) === 403, 'an editor member cannot add an editor guest');
  await g.addGuest(w.ed, w.show, { email: 'gus.ac@example.test', role: 'commenter' });
  const view = await acc.projectAccess(w.gus, w.show, 'view');
  check(view.ok && view.guest === 'commenter', 'a commenter guest opens the show', view);
  check((await acc.projectAccess(w.gus, w.show, 'comment')).ok, 'and may comment');
  const edit = await acc.projectAccess(w.gus, w.show, 'edit');
  check(!edit.ok && edit.status === 403, 'but not edit');
  check(!(await acc.projectAccess(w.gus, w.other, 'view')).ok, "a guest cannot reach the workspace's other show (404)");
  check(!(await acc.canInProject(w.gus, w.other, 'view')), 'canInProject agrees');
  const scope = await acc.workspaceScope(w.gus);
  check(String(scope.ws._id) !== String(w.ws), "the guest's lists stay in their own workspace");
  const shared = await g.sharedWithMe(w.gus);
  check(shared.length === 1 && shared[0].id === String(w.show), 'Shared with you lists only that show', shared);
  check(await aiGate(w.gus, String(w.take)) === 403, 'a guest is refused AI features');
  check(await aiGate(w.ed, String(w.take)) === 0, 'a member passes the AI gate');
  check(await aiGate(w.gus, String(w.otherTake)) === 0, 'the gate leaves other shows to their own access check');

  const before = (await seatState((await acc.loadWorkspace(w.ws))!)).used;
  await g.addGuest(w.adm, w.show, { email: 'gus.ac@example.test', role: 'editor' });
  check((await acc.projectAccess(w.gus, w.show, 'edit')).ok, 'an editor guest edits that show');
  check(!(await acc.projectAccess(w.gus, w.other, 'edit')).ok, 'still nothing on the other show');
  check((await seatState((await acc.loadWorkspace(w.ws))!)).used === before + 1, 'an editor guest takes a seat; a commenter does not');

  await g.addGuest(w.own, w.show, { email: 'later.ac@example.test', role: 'commenter' });
  const User = (await import('../../../models/User')).default;
  const later = await User.create({ name: 'Later Ac', email: 'later.ac@example.test', provider: 'local', emailVerified: false });
  check(!(await acc.projectAccess(String(later._id), w.show, 'view')).ok, 'an unverified address does not claim an invite');
  await User.updateOne({ _id: later._id }, { $set: { emailVerified: true } });
  check((await acc.projectAccess(String(later._id), w.show, 'view')).ok, 'the address, verified, claims it');
  await ShowGuest.updateOne({ projectId: w.show, email: 'later.ac@example.test' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  check(!(await acc.projectAccess(String(later._id), w.show, 'view')).ok, 'an ended guest loses access');
  const list = await g.listGuests(w.own, w.show);
  const gusRow = list.guests.find((x) => x.email === 'gus.ac@example.test');
  check(Boolean(gusRow) && list.can.editor, 'the owner lists guests and may add editors');
  check((await refusal(g.listGuests(w.gus, w.show))) === 403, 'a guest cannot see or manage the guest list');
  check((await refusal(g.removeGuest(w.ed, w.show, gusRow?.id))) === 403, 'an editor member cannot remove an editor guest');
  await g.removeGuest(w.adm, w.show, gusRow?.id);
  check(!(await acc.projectAccess(w.gus, w.show, 'view')).ok, 'a removed guest loses access');
}

async function requests(w: World): Promise<void> {
  const r = await import('../requests');
  const acc = await import('../../workspaceAccess');
  const { AccessRequest } = await import('../../../models/AccessRequest');
  const { Notification } = await import('../../../models/Notification');
  check((await r.requestAccess(w.out, { projectId: String(new mongoose.Types.ObjectId()) })).state === 'sent', 'an unknown id answers the same "sent"');
  check(await AccessRequest.countDocuments({ userId: w.out }) === 0, 'and stores nothing');
  check((await r.requestAccess(w.ed, { projectId: String(w.show) })).state === 'open', 'a member is told they can open it');
  await r.requestAccess(w.out, { projectId: String(w.show), message: 'I am the sponsor' });
  await r.requestAccess(w.out, { projectId: String(w.show) });
  check(await AccessRequest.countDocuments({ userId: w.out, status: 'pending' }) === 1, 'asking twice keeps one open request');
  await new Promise((done) => setTimeout(done, 300));
  check(await Notification.countDocuments({ kind: 'access_request', userId: { $in: [w.own, w.adm] } }) === 2, 'owner and admin are told');
  check(await Notification.countDocuments({ kind: 'access_request', userId: w.ed }) === 0, 'editors are not');
  const row = await AccessRequest.findOne({ userId: w.out, status: 'pending' });
  check((await refusal(r.viewRequest(w.ed, row?._id))) === 404, 'an editor cannot see or answer it');
  check((await refusal(r.decideRequest(w.out, row?._id, { decision: 'approve' }))) === 404, 'the asker cannot answer their own request');
  await r.decideRequest(w.adm, row?._id, { decision: 'approve', role: 'commenter' });
  check((await acc.projectAccess(w.out, w.show, 'view')).ok, 'approved: they open the show as a guest');
  check(!(await acc.projectAccess(w.out, w.other, 'view')).ok, 'and only that show');
  check(await Notification.countDocuments({ kind: 'access_decision', userId: w.out }) === 1, 'the asker hears the answer');
  check((await refusal(r.decideRequest(w.own, row?._id, { decision: 'deny' }))) === 409, 'an answered request cannot be answered again');
  await r.requestAccess(w.out, { projectId: String(w.other) });
  const second = await AccessRequest.findOne({ userId: w.out, status: 'pending' });
  await r.decideRequest(w.own, second?._id, { decision: 'deny' });
  check(!(await acc.projectAccess(w.out, w.other, 'view')).ok, 'denied: still no access');
}

async function main(): Promise<void> {
  await openCheckDb('access');
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording } = await import('../../../models/Project');
  const { ShowGuest } = await import('../../../models/ShowGuest');
  const { AccessRequest } = await import('../../../models/AccessRequest');
  const { Notification } = await import('../../../models/Notification');
  await Promise.all([ShowGuest.init(), AccessRequest.init(), Notification.init()]);
  const mk = (name: string, email: string) => User.create({ name, email, provider: 'local', emailVerified: true });
  const [own, adm, ed, gus, out] = await Promise.all([mk('Own Ac', 'own.ac@example.test'), mk('Adm Ac', 'adm.ac@example.test'), mk('Ed Ac', 'ed.ac@example.test'), mk('Gus Ac', 'gus.ac@example.test'), mk('Out Ac', 'out.ac@example.test')]);
  const now = new Date();
  const ws = await Workspace.create({ name: 'Access team', ownerId: own._id, members: [{ userId: own._id, role: 'owner', joinedAt: now }, { userId: adm._id, role: 'admin', joinedAt: now }, { userId: ed._id, role: 'editor', joinedAt: now }] });
  const [show, other] = await Promise.all([Project.create({ userId: own._id, workspaceId: ws._id, name: 'Shared show' }), Project.create({ userId: own._id, workspaceId: ws._id, name: 'Private show' })]);
  const [take, otherTake] = await Promise.all([Recording.create({ projectId: show._id, name: 'T', duration: 5, status: 'ready' }), Recording.create({ projectId: other._id, name: 'T2', duration: 5, status: 'ready' })]);
  const id = (u: { _id: unknown }) => String(u._id);
  const w: World = { own: id(own), adm: id(adm), ed: id(ed), gus: id(gus), out: id(out), ws: ws._id as Id, show: show._id as Id, other: other._id as Id, take: take._id as Id, otherTake: otherTake._id as Id };
  try {
    await guests(w);
    await requests(w);
  } finally {
    await Promise.all([
      ShowGuest.deleteMany({}), AccessRequest.deleteMany({}), Notification.deleteMany({}),
      Recording.deleteMany({ projectId: { $in: [show._id, other._id] } }), Project.deleteMany({}), Workspace.deleteMany({}), User.deleteMany({ email: /\.ac@example\.test$/ }),
    ]);
    fs.rmSync(outbox, { recursive: true, force: true });
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
