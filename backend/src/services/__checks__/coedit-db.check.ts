/**
 * collab-coediting phase 2 against the real save path, sockets and a
 * throwaway Mongo db (controllers/editController.ts saveEdit,
 * services/editRoom.ts announceSave/savesSince, controllers/
 * transcriptCorrectionController.ts, services/editRoomWords.ts,
 * services/review/reviewPresence.ts). The cut merge itself is the editor's
 * (frontend lib/edit/merge.ts + cutMerge.ts), loaded here as is:
 * - concurrent cuts: the second save is refused (409, server ordered), the
 *   editor merges onto the stored edit and both people's cuts are stored;
 *   `edit:saved` names the cut stretches and who made them
 * - the same stretch cut by both: cut once, the overlap named
 * - reconnect replay: an editor back after a drop joins with the revision it
 *   last saw and gets the saves it missed, in order, from the save log
 * - transcript fixes: two editors correcting different words at once both
 *   land; the same word corrected twice keeps the first and answers the
 *   second with it (`skipped`); every editor hears `edit:words` with a rev
 * - review page viewers show in the room and in a joiner's list; invented
 *   browser keys cannot lock real viewers out (services/review/reviewAdmission.ts):
 *   one network (IPv4 /24, IPv6 /64) keeps at most 3 anonymous rows, an
 *   established viewer of another network survives a flood, concurrent new
 *   keys settle under the caps, new keys are rate limited per network and per
 *   link (one network's flood does not stop another's viewer), a
 *   signed-in viewer is always stored, a known key refreshes, only a hash of
 *   the network is kept
 *
 *   run (from backend/):  npx tsx src/services/__checks__/coedit-db.check.ts
 *   needs: Mongo (CHECK_MONGO_URI or localhost:27017).
 */
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean, detail?: unknown): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const oid = () => new mongoose.Types.ObjectId();

type Range = { from: number; to: number };
type Clip = { id: string; start: number; end: number };
type Doc = { clips: Clip[] } & Record<string, unknown>;
interface MergeModule { merge3: (b: Doc, k: Doc, i: Doc) => { doc: Doc; conflicts: string[]; overlaps: Range[] } }

interface Client { socket: ClientSocket; got: Array<{ event: string; data: unknown }> }
const count = (c: Client, event: string) => c.got.filter((g) => g.event === event).length;
const last = (c: Client, event: string) => [...c.got].reverse().find((g) => g.event === event)?.data as Record<string, unknown> | undefined;
/** The first `event` carrying revision `rev`, waiting up to 5 s for it (a busy machine can take longer than a fixed pause). */
async function savedRev(c: Client, rev: number): Promise<Record<string, unknown> | undefined> {
  for (let waited = 0; waited < 5000; waited += 50) {
    const hit = c.got.find((g) => g.event === 'edit:saved' && (g.data as { rev?: number }).rev === rev);
    if (hit) return hit.data as Record<string, unknown>;
    await pause(50);
  }
  return undefined;
}

async function server(): Promise<{ port: number; close: () => void }> {
  const { registerEditRoomHandlers } = await import('../../socket/handlers/editRoomHandlers');
  const { guardPayloads } = await import('../../socket/payloadGuard');
  const { setSocketRef } = await import('../socketRef');
  const httpServer = http.createServer();
  const io = new Server(httpServer);
  io.use((socket, next) => { socket.data.userId = (socket.handshake.auth as { userId?: string }).userId; next(); });
  io.on('connection', (socket) => { guardPayloads(socket); registerEditRoomHandlers(io, socket); });
  setSocketRef(io);
  return new Promise((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve({ port: (httpServer.address() as AddressInfo).port, close: () => { void io.close(); httpServer.close(); } }));
  });
}

function client(port: number, userId: string): Promise<Client> {
  const socket = connect(`http://127.0.0.1:${port}`, { auth: { userId }, transports: ['websocket'], forceNew: true });
  const c: Client = { socket, got: [] };
  socket.onAny((event: string, data: unknown) => { c.got.push({ event, data }); });
  return new Promise((resolve) => socket.on('connect', () => resolve(c)));
}
const join = (c: Client, editId: string, since?: number): Promise<Record<string, unknown>> =>
  new Promise((resolve) => c.socket.emit('edit:join', { editId, ...(since !== undefined ? { since } : {}) }, (a: Record<string, unknown>) => resolve(a)));

interface Fixture { owner: string; editor: string; project: mongoose.Types.ObjectId; recording: string; edit: string; base: Doc }

async function seed(): Promise<Fixture> {
  const { Workspace } = await import('../../models/Workspace');
  const { Project, Edit, Recording } = await import('../../models/Project');
  const { Transcript } = await import('../../models/Transcript');
  const User = (await import('../../models/User')).default;
  const [owner, editor] = [oid(), oid()];
  await User.collection.insertMany([{ _id: owner, name: 'Olive Owner', email: 'o@example.test' }, { _id: editor, name: 'Maya Editor', email: 'm@example.test' }]);
  const ws = oid(), project = oid(), recording = oid(), edit = oid();
  await Workspace.collection.insertOne({ _id: ws, name: 'Team', ownerId: owner, members: [{ userId: owner, role: 'owner' }, { userId: editor, role: 'editor' }] });
  await Project.collection.insertOne({ _id: project, userId: owner, workspaceId: ws, name: 'Show' });
  await Recording.collection.insertOne({ _id: recording, projectId: project, userId: owner, name: 'Take', status: 'ready', duration: 20, audioOnly: true });
  const words = Array.from({ length: 10 }, (_, i) => ({ start: i * 2, end: i * 2 + 1, text: `word${i}` }));
  await Transcript.collection.insertOne({ recordingId: recording, language: 'en', words, fullText: words.map((w) => w.text).join(' '), duration: 20, translations: [], speakers: [] });
  const base: Doc = { v: 1, format: 'landscape', clips: [{ id: 'k0', start: 0, end: 20 }], people: {}, layouts: [], overlays: [], sounds: [], captions: { on: true, style: 'clean' }, audio: { loudness: '-16' } };
  await Edit.collection.insertOne({ _id: edit, projectId: project, recordingId: recording, userId: owner, name: 'Cut', timeline: base, rev: 1, duration: 20, updatedAt: new Date() });
  return { owner: String(owner), editor: String(editor), project, recording: String(recording), edit: String(edit), base };
}

interface Res { statusCode: number; body: Record<string, unknown> }
function fakeRes(): Res & { status: (n: number) => unknown; json: (b: Record<string, unknown>) => unknown } {
  return { statusCode: 200, body: {}, status(n: number) { this.statusCode = n; return this; }, json(b: Record<string, unknown>) { this.body = b; return this; } };
}
async function put(userId: string, editId: string, body: Record<string, unknown>): Promise<Res> {
  const { saveEdit } = await import('../../controllers/editController');
  const res = fakeRes();
  await saveEdit({ user: { userId }, params: { id: editId }, body, headers: {} } as never, res as never);
  return res;
}
async function correct(userId: string, recordingId: string, changes: Array<{ i: number; from: string; to: string }>): Promise<Res> {
  const { correctTranscriptWords } = await import('../../controllers/transcriptCorrectionController');
  const res = fakeRes();
  await correctTranscriptWords({ user: { userId }, params: { id: recordingId }, body: { changes }, method: 'PATCH', headers: {} } as never, res as never);
  return res;
}

const cover = (clips: Clip[]) => JSON.stringify(clips.map((c) => [c.start, c.end]).sort((a, b) => a[0] - b[0]));
const withClips = (d: Doc, clips: Clip[]): Doc => ({ ...d, clips });

/** Saves `mine` (made on `base` at `rev`); on 409 merges onto the stored edit as the editor does and saves again. */
async function saveMerging(M: MergeModule, userId: string, f: Fixture, base: Doc, rev: number, mine: Doc): Promise<{ res: Res; merged?: { conflicts: string[]; overlaps: Range[] } }> {
  const first = await put(userId, f.edit, { doc: mine, rev });
  if (first.statusCode !== 409) return { res: first };
  const stored = first.body.edit as { rev: number; doc: Doc };
  const m = M.merge3(base, stored.doc, mine);
  return { res: await put(userId, f.edit, { doc: m.doc, rev: stored.rev }), merged: { conflicts: m.conflicts, overlaps: m.overlaps } };
}

async function cuts(M: MergeModule, c: Record<string, Client>, f: Fixture): Promise<Doc> {
  const a = withClips(f.base, [{ id: 'k0', start: 0, end: 4 }, { id: 'a1', start: 6, end: 20 }]);
  const b = withClips(f.base, [{ id: 'k0', start: 0, end: 12 }, { id: 'b1', start: 15, end: 20 }]);
  const ra = await saveMerging(M, f.owner, f, f.base, 1, a);
  t('first cut lands', ra.res.statusCode === 200 && ra.res.body.rev === 2, ra.res.body);
  const heard = await savedRev(c.b, 2);
  t('edit:saved names the stretch cut and who cut it', JSON.stringify(heard?.cut) === JSON.stringify([{ from: 4, to: 6 }]) && (heard?.by as { name?: string })?.name === 'Olive Owner', heard);
  const rb = await saveMerging(M, f.editor, f, f.base, 1, b);
  t('concurrent cut: refused first, merged, then stored', rb.res.statusCode === 200 && rb.res.body.rev === 3 && rb.merged?.conflicts.length === 0, rb);
  const doc = rb.res.body.doc as Doc;
  t('both people\'s cuts are stored', cover(doc.clips) === JSON.stringify([[0, 4], [6, 12], [15, 20]]), doc.clips);
  const second = await savedRev(c.a, 3);
  t('the merged save names only its own new cuts', JSON.stringify(second?.cut) === JSON.stringify([{ from: 12, to: 15 }]), second);

  // The same stretch cut by both from rev 3.
  const sa = withClips(doc, doc.clips.flatMap((x) => (x.start === 6 ? [{ ...x, end: 8 }] : [x])));
  const sb = withClips(doc, doc.clips.flatMap((x) => (x.start === 6 ? [{ ...x, end: 7 }, { id: 'b2', start: 9, end: 12 }] : [x])));
  const r1 = await saveMerging(M, f.owner, f, doc, 3, sa);
  const r2 = await saveMerging(M, f.editor, f, doc, 3, sb);
  const after = r2.res.body.doc as Doc;
  t('same stretch: both stored, cut once', r1.res.statusCode === 200 && r2.res.statusCode === 200 && cover(after.clips) === JSON.stringify([[0, 4], [6, 7], [15, 20]]), after?.clips);
  t('same stretch: the overlap is named, no conflict', JSON.stringify(r2.merged?.overlaps) === JSON.stringify([{ from: 8, to: 9 }]) && r2.merged?.conflicts.length === 0, r2.merged);
  return after;
}

async function replay(port: number, c: Record<string, Client>, f: Fixture, doc: Doc): Promise<void> {
  c.b.socket.close();
  await pause(100);
  const one = withClips(doc, doc.clips.filter((x) => x.start !== 15));
  const r6 = await put(f.owner, f.edit, { doc: one, rev: 5 });
  const r7 = await put(f.owner, f.edit, { name: 'Renamed while away', rev: 6 });
  t('two saves while the editor is away', r6.statusCode === 200 && r7.statusCode === 200 && r7.body.rev === 7, [r6.body, r7.body]);
  await pause(150);
  const back = await client(port, f.editor);
  const ack = await join(back, f.edit, 5);
  const missed = (ack.missed ?? []) as Array<{ rev: number; parts: string[]; cut: Range[]; renamed: boolean; by: { name: string } }>;
  t('rejoin carries the stored rev', ack.ok === true && ack.rev === 7, ack);
  t('missed saves come back in order, complete', ack.complete === true && missed.map((m) => m.rev).join() === '6,7', missed);
  t('replayed saves say who and where', missed[0]?.by.name === 'Olive Owner' && JSON.stringify(missed[0]?.cut) === JSON.stringify([{ from: 15, to: 20 }]) && missed[1]?.renamed === true, missed);
  const fresh = await join(back, f.edit, 7);
  t('nothing missed when up to date', (fresh.missed as unknown[] | undefined)?.length === 0 && fresh.complete === true, fresh);
  const { EditSaveLog } = await import('../../models/EditSaveLog');
  await EditSaveLog.deleteMany({ rev: { $lte: 3 } });
  const gap = await join(back, f.edit, 1);
  t('a log that no longer reaches back says so', gap.complete === false, gap);
  c.b = back;
}

async function words(c: Record<string, Client>, f: Fixture): Promise<void> {
  const [x, y] = await Promise.all([
    correct(f.owner, f.recording, [{ i: 1, from: 'word1', to: 'one' }]),
    correct(f.editor, f.recording, [{ i: 2, from: 'word2', to: 'two' }]),
  ]);
  t('different words corrected at once: both stored', x.statusCode === 200 && y.statusCode === 200, [x.body, y.body]);
  const { Transcript } = await import('../../models/Transcript');
  const tr = await Transcript.findOne({ recordingId: f.recording }).lean<{ words: Array<{ text: string; original?: string }>; wordsRev: number; fullText: string }>();
  t('both words are in the transcript', tr?.words[1].text === 'one' && tr?.words[2].text === 'two' && tr?.words[1].original === 'word1' && tr?.wordsRev === 2, tr?.words.slice(0, 3));
  t('full text follows both', tr?.fullText.startsWith('word0 one two word3') === true, tr?.fullText);
  const first = await correct(f.owner, f.recording, [{ i: 5, from: 'word5', to: 'five' }]);
  const late = await correct(f.editor, f.recording, [{ i: 5, from: 'word5', to: 'FIVE' }, { i: 6, from: 'word6', to: 'six' }]);
  const skipped = late.body.skipped as Array<{ i: number; text: string }>;
  t('same word twice: first kept, second told', first.statusCode === 200 && late.statusCode === 200 && skipped.length === 1 && skipped[0].i === 5 && skipped[0].text === 'five', late.body);
  t('the rest of that batch still lands', (late.body.words as Array<{ i: number; text: string }>).some((w) => w.i === 6 && w.text === 'six') && late.body.rev === 4, late.body);
  await pause(200);
  const heard = c.a.got.filter((g) => g.event === 'edit:words').map((g) => g.data as { rev: number; words: Array<{ i: number; text: string }>; by: { name: string } });
  t('every editor hears each correction with its rev and who', heard.map((h) => h.rev).sort().join() === '1,2,3,4' && heard.some((h) => h.by.name === 'Maya Editor' && h.words.some((w) => w.text === 'six')), heard);
  const same = await correct(f.owner, f.recording, [{ i: 6, from: 'word6', to: 'six' }]);
  await pause(150);
  t('a correction already made changes nothing and is not announced', same.body.rev === 4 && c.a.got.filter((g) => g.event === 'edit:words').length === 4, same.body);
}

async function reviewers(port: number, c: Record<string, Client>, f: Fixture): Promise<void> {
  const { markReviewer, reviewersOf } = await import('../review/reviewPresence');
  const opened = {
    share: { _id: oid(), kind: 'export' }, userName: null,
    target: { editId: new mongoose.Types.ObjectId(f.edit), projectId: f.project, recordingId: new mongoose.Types.ObjectId(f.recording) },
    actor: { kind: 'reviewer', reviewerId: 'rv-1', link: { access: 'comment' } },
  };
  await markReviewer(opened as never, { name: 'Rita Reviewer' });
  await pause(150);
  const v = last(c.a, 'edit:viewer') as { viewer?: { name: string; key: string }; gone?: boolean } | undefined;
  t('a review page viewer reaches the editors', v?.viewer?.name === 'Rita Reviewer' && v?.gone === false && v.viewer.key.length === 16 && !JSON.stringify(v).includes('rv-1'), v);
  const late = await client(port, f.owner);
  const ack = await join(late, f.edit);
  t('a joiner gets the viewers already watching', (ack.viewers as Array<{ name: string }>).some((x) => x.name === 'Rita Reviewer'), ack.viewers);
  await markReviewer(opened as never, { gone: true });
  await pause(150);
  t('leaving the review page is told and listed no more', (last(c.a, 'edit:viewer') as { gone?: boolean })?.gone === true && (await reviewersOf(f.edit)).length === 0);
  late.socket.close();
  await capped(opened);
}

type Opened = { share: { _id: mongoose.Types.ObjectId } } & Record<string, unknown>;
const anonOf = (opened: Opened, id: string) => ({ ...opened, actor: { kind: 'reviewer', reviewerId: id, link: { access: 'comment' } } });

/** Rows seen on several beats from many networks, straight into the table. */
async function seedEstablished(shareId: mongoose.Types.ObjectId, n: number, editIds: mongoose.Types.ObjectId[]): Promise<void> {
  const { ReviewPresence } = await import('../../models/ReviewPresence');
  const { groupHashOf } = await import('../review/reviewAdmission');
  await ReviewPresence.insertMany(Array.from({ length: n }, (_, i) => ({
    shareId, key: `r:est-${i}`, name: '', signedIn: false, editIds, beats: 3, ipHash: groupHashOf(String(shareId), `10.${i}.0.1`), seenAt: new Date(Date.now() - 5000),
  })));
}

/** Invented browser keys cannot fill the link or keep real viewers out (security review 2026-12-19). */
async function capped(opened: Opened): Promise<void> {
  const { markReviewer } = await import('../review/reviewPresence');
  const A = await import('../review/reviewAdmission');
  const { memoryHits } = await import('../socketRateLimit');
  const { ReviewPresence } = await import('../../models/ReviewPresence');
  const shareId = opened.share._id;
  const editIds = [new mongoose.Types.ObjectId()];
  const rows = (extra: Record<string, unknown> = {}) => ReviewPresence.countDocuments({ shareId, ...extra });
  const has = async (key: string) => (await rows({ key })) === 1;
  const fresh = () => { A.setNewKeyHitsForChecks(async () => ({ count: 1, ttlMs: 60_000 })); return ReviewPresence.deleteMany({ shareId }); };

  t('networks: IPv6 by /64, IPv4 by /24', A.ipGroup('2001:db8:1:2::1') === A.ipGroup('2001:0db8:0001:0002:ffff:1:2:3') && A.ipGroup('2001:db8:1:2::1') !== A.ipGroup('2001:db8:1:3::1')
    && A.ipGroup('198.51.100.7') === A.ipGroup('::ffff:198.51.100.200') && A.ipGroup('198.51.100.7') !== A.ipGroup('198.51.101.7'), [A.ipGroup('2001:db8:1:2::1'), A.ipGroup('::ffff:198.51.100.200')]);
  await fresh();
  for (let i = 0; i < 12; i++) await markReviewer(anonOf(opened, `v6-${i}`) as never, {}, `2001:db8:1:2::${(i + 1).toString(16)}`);
  t('many addresses in one /64 count as one network', (await rows()) === A.MAX_PER_GROUP && await has('r:v6-11'), await rows());
  const stored = await ReviewPresence.findOne({ shareId, key: 'r:v6-11' }).lean<{ ipHash?: string }>();
  t('only a hash of the network is stored', typeof stored?.ipHash === 'string' && stored.ipHash.length === 32 && !JSON.stringify(stored).includes('2001:db8'), stored);

  await fresh();
  await seedEstablished(shareId, A.MAX_ANON - 1, editIds);
  for (let i = 0; i < 30; i++) await markReviewer(anonOf(opened, `flood-${i}`) as never, {}, `2001:db8:${(i + 16).toString(16)}::1`);
  t('a flood from many networks never pushes out an established viewer', (await rows({ key: /^r:est-/ })) === A.MAX_ANON - 1 && (await rows()) <= A.MAX_ANON, await rows());

  await fresh();
  await seedEstablished(shareId, A.MAX_ANON - 5, editIds);
  await Promise.all(Array.from({ length: 20 }, (_, i) => markReviewer(anonOf(opened, `race-${i}`) as never, {}, `203.0.${i}.9`)));
  t('20 new keys at once from many networks settle under the link cap', (await rows()) <= A.MAX_ANON && (await rows({ key: /^r:est-/ })) === A.MAX_ANON - 5, await rows());
  await fresh();
  await Promise.all(Array.from({ length: 20 }, (_, i) => markReviewer(anonOf(opened, `same-${i}`) as never, {}, `192.0.2.${i + 1}`)));
  t('20 new keys at once from one network settle under its cap', (await rows()) <= A.MAX_PER_GROUP && (await rows()) >= 1, await rows());

  await ReviewPresence.deleteMany({ shareId });
  A.setNewKeyHitsForChecks(memoryHits());
  for (let i = 0; i < A.NEW_PER_MIN + 5; i++) await markReviewer(anonOf(opened, `g-${i}`) as never, {}, `2001:db8:aa:1::${(i + 1).toString(16)}`);
  t('new keys are rate limited per network', await has(`r:g-${A.NEW_PER_MIN - 1}`) && !(await has(`r:g-${A.NEW_PER_MIN}`)) && (await rows()) === A.MAX_PER_GROUP);
  await markReviewer(anonOf(opened, 'rate-0') as never, {}, '100.64.0.1');
  t('a flood from one network does not stop a new viewer from another', await has('r:rate-0'));
  await ReviewPresence.deleteMany({ shareId });
  A.setNewKeyHitsForChecks(memoryHits());
  for (let i = 0; i <= A.NEW_PER_LINK_MIN; i++) await markReviewer(anonOf(opened, `l-${i}`) as never, {}, `100.${64 + (i >> 8)}.${i & 255}.1`);
  t('the whole link has a higher cap of its own', await has(`r:l-${A.NEW_PER_LINK_MIN - 1}`) && !(await has(`r:l-${A.NEW_PER_LINK_MIN}`)));
  await ReviewPresence.deleteMany({ shareId });
  A.setNewKeyHitsForChecks(memoryHits());
  await markReviewer(anonOf(opened, 'rate-0') as never, {}, '100.64.0.1');
  await markReviewer(anonOf(opened, 'rate-0') as never, { name: 'Still here' }, '100.64.0.1');
  t('a known key still refreshes past the limit and counts a beat', ((await ReviewPresence.findOne({ shareId, key: 'r:rate-0' }).lean<{ name: string; beats: number }>()) ?? { name: '', beats: 0 }).beats === 2);

  await fresh();
  await seedEstablished(shareId, A.MAX_ANON, editIds);
  await markReviewer(anonOf(opened, 'turned-away') as never, {}, '198.18.0.1');
  t('nothing may go: the newcomer is turned away', !(await has('r:turned-away')) && (await rows()) === A.MAX_ANON);
  const member = { ...opened, userName: 'Sam Signed', actor: { kind: 'member', userId: String(oid()), link: { access: 'comment' } } };
  await markReviewer(member as never, {}, '198.18.0.1');
  t('a signed-in viewer is stored after the anonymous cap is reached', (await rows({ signedIn: true })) === 1 && (await rows()) === A.MAX_ANON + 1);
  A.setNewKeyHitsForChecks(null);
  await ReviewPresence.deleteMany({ shareId });
}

async function main(): Promise<void> {
  await openCheckDb('coedit');
  const M = (await import(path.resolve(__dirname, '../../../../frontend/lib/edit/merge.ts'))) as MergeModule;
  const f = await seed();
  const s = await server();
  try {
    const [a, b] = await Promise.all([client(s.port, f.owner), client(s.port, f.editor)]);
    const c: Record<string, Client> = { a, b };
    t('both join', (await join(a, f.edit)).ok === true && (await join(b, f.edit)).ok === true);
    const doc = await cuts(M, c, f);
    await replay(s.port, c, f, doc);
    await words(c, f);
    await reviewers(s.port, c, f);
    t('nobody outside got anything', count(c.a, 'edit:gone') === 0);
    Object.values(c).forEach((x) => x.socket.close());
  } finally {
    s.close();
    await closeCheckDb();
  }
  process.stdout.write(`coedit-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch((error: unknown) => { process.stdout.write(`coedit-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
