/**
 * Ask Cue never reads a show its person is only a guest on (guests get no
 * AI; middleware/guestAiGate.ts AGENT_READS, services/workspaceAccess.ts
 * projectAccess under an agent sign-in), against a real local Mongo and the
 * real library, recording and clip routers mounted as server.ts mounts them,
 * called from loopback with an agent sign-in (`agt`):
 * a person who is a guest on show X and owns show Y gets Y and never X in
 * the library (also when asking for X by id), 403 guest-no-ai on X's
 * transcript and clips, while Y's reads work; the same person's ordinary
 * sign-in still opens X (guests keep their normal access).
 *
 *   run:   npx tsx src/services/agent/__checks__/agent-guest-reads-db.check.ts
 *   needs: CHECK_MONGO_URI (its own database) and a throwaway redis-server (routers load queues).
 */
import dotenv from 'dotenv';
dotenv.config();
import express from 'express';
import cookieParser from 'cookie-parser';
import type { AddressInfo } from 'node:net';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

interface Lib { items?: Array<{ showId: string }>; shows?: Array<{ id: string }> }

async function main(): Promise<void> {
  await openCheckDb('agent-guest-reads');
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording } = await import('../../../models/Project');
  const { ShowGuest } = await import('../../../models/ShowGuest');
  const { guestAiGate } = await import('../../../middleware/guestAiGate');
  const { requestOrigin } = await import('../../../middleware/requestOrigin');
  const { generateAccessToken, generateAgentToken } = await import('../../../utils/jwt');
  const libraryRoutes = (await import('../../../routes/libraryRoutes')).default;
  const recordingRoutes = (await import('../../../routes/recordingRoutes')).default;
  const clipRoutes = (await import('../../../routes/clipRoutes')).default;
  const mk = (name: string, email: string) => User.create({ name, email, provider: 'local', emailVerified: true });
  const [owner, gus] = await Promise.all([mk('Own Ag', 'own.ag@example.test'), mk('Gus Ag', 'gus.ag@example.test')]);
  const now = new Date();
  const team = await Workspace.create({ name: 'Team X', ownerId: owner._id, members: [{ userId: owner._id, role: 'owner', joinedAt: now }] });
  const x = await Project.create({ userId: owner._id, workspaceId: team._id, name: 'Show X (guest)' });
  const y = await Project.create({ userId: gus._id, name: 'Show Y (own)' });
  const [recX, recY] = await Promise.all([
    Recording.create({ projectId: x._id, name: 'X take', duration: 10, status: 'ready' }),
    Recording.create({ projectId: y._id, name: 'Y take', duration: 10, status: 'ready' }),
  ]);
  await ShowGuest.create({ projectId: x._id, workspaceId: team._id, email: 'gus.ag@example.test', userId: gus._id, role: 'editor', invitedBy: owner._id });
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(guestAiGate);
  app.use(requestOrigin);
  app.use('/api/library', libraryRoutes);
  app.use('/api/recordings', recordingRoutes);
  app.use('/api/clips', clipRoutes);
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const who = { userId: String(gus._id), email: 'gus.ag@example.test', tokenVersion: 0 };
  const agent = generateAgentToken(who, String(gus._id).replace(/.$/, 'a'));
  const person = generateAccessToken(gus);
  const get = async (token: string, path: string) => {
    const r = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${token}` } });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as Lib & { code?: string } };
  };
  try {
    const lib = await get(agent, '/api/library');
    check(lib.status === 200, 'the agent reads the library', lib.status);
    check((lib.body.shows ?? []).some((s) => s.id === String(y._id)) && !(lib.body.shows ?? []).some((s) => s.id === String(x._id)), 'it sees show Y, never the guest show X', lib.body.shows);
    const askedX = await get(agent, `/api/library?show=${x._id}`);
    check(!(askedX.body.shows ?? []).some((s) => s.id === String(x._id)) && !(askedX.body.items ?? []).some((i) => i.showId === String(x._id)), 'asking for X by id adds nothing');
    const personX = await get(person, `/api/library?show=${x._id}`);
    check((personX.body.shows ?? []).some((s) => s.id === String(x._id)), 'the person\'s own sign-in still opens X (ordinary access unchanged)');

    const tX = await get(agent, `/api/recordings/${recX._id}/transcript`);
    check(tX.status === 403 && tX.body.code === 'guest-no-ai', "the agent is refused X's transcript", tX);
    const tY = await get(agent, `/api/recordings/${recY._id}/transcript`);
    check(tY.status !== 403 && tY.status !== 401, "the agent reads Y's transcript", tY.status);
    check((await get(person, `/api/recordings/${recX._id}/transcript`)).status !== 403, "the person's own sign-in reads X's transcript");

    const cX = await get(agent, `/api/clips?recordingId=${recX._id}`);
    check(cX.status === 403 && cX.body.code === 'guest-no-ai', "the agent is refused X's clips", cX);
    const cY = await get(agent, `/api/clips?recordingId=${recY._id}`);
    check(cY.status === 200, "the agent reads Y's clips", cY.status);
    check((await get(person, `/api/clips?recordingId=${recX._id}`)).status === 200, "the person's own sign-in lists X's clips");
    // The same reads with case and slash variants (Express routes them all the same way).
    for (const path of [`/API/Recordings/${recX._id}/Transcript`, `/api/recordings/${recX._id}/transcript/`, `/API/CLIPS/?recordingId=${recX._id}`]) {
      const v = await get(agent, path);
      check(v.status === 403 && v.body.code === 'guest-no-ai', `a variant of an agent read is refused too: ${path}`, v);
    }
  } finally {
    srv.close();
    await Promise.all([ShowGuest.deleteMany({}), Recording.deleteMany({}), Project.deleteMany({}), Workspace.deleteMany({}), User.deleteMany({ email: /\.ag@example\.test$/ })]);
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
