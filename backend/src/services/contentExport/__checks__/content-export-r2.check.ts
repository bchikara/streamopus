/**
 * "Download all my content" end to end against real storage (services/contentExport/):
 * a person with a show, a take (camera, mixed file, a missing file and one larger than a part), a
 * transcript, an edit's export, a clip, show notes, a post, a podcast episode, a take in the Trash and
 * hostile names. The build (run inline, no queue) makes two zip parts and one large-file link; the
 * person is emailed once; each part, fetched through its signed link, opens with the strict zip reader
 * and carries the manifest; paths are safe; secrets and trashed takes are left out; another person
 * gets no link; a second request while one runs is refused; a member cannot export the workspace;
 * after 7 days (time hook) the parts are deleted and links stop.
 *
 *   run:   npx tsx src/services/contentExport/__checks__/content-export-r2.check.ts
 *   needs: a local mongod on :27017 (a database of its own, utils/__checks__/checkDb), Redis, and R2 or
 *          MinIO keys in .env (R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME).
 *          Every object it writes is removed at the end.
 */
import dotenv from 'dotenv';
dotenv.config();
import os from 'os';
import path from 'path';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { Seeder, check, finish, id } from '../../__checks__/accountSeed';
import { cleanName, readPackZip, type ZipFile } from '../../../utils/packZip';

type Id = mongoose.Types.ObjectId;
const MB = 1024 * 1024;
const outbox = mkdtempSync(path.join(os.tmpdir(), 'cue-ce-outbox-'));
process.env.EMAIL_OUTBOX_DIR = outbox;
process.env.EMAIL_MODE = 'outbox';
process.env.CONTENT_EXPORT_PART_MB = '1';

const bytes = (n: number, fill: number): Buffer => Buffer.alloc(n, fill);
const BASE = `uploads/check-ce/${process.pid}`;

async function load() {
  const P = await import('../../../models/Project');
  return {
    P, User: (await import('../../../models/User')).default, Track: (await import('../../../models/Track')).Track,
    Transcript: (await import('../../../models/Transcript')).Transcript, Clip: (await import('../../../models/Clip')).Clip,
    Draft: (await import('../../../models/RepurposeDraft')).RepurposeDraft, Post: (await import('../../../models/SocialPost')).SocialPost,
    Podcast: (await import('../../../models/Podcast')).Podcast, Episode: (await import('../../../models/Podcast')).PodcastEpisode,
    Workspace: (await import('../../../models/Workspace')).Workspace, ContentExport: (await import('../../../models/ContentExport')).ContentExport,
    r2: await import('../../r2Service'), store: await import('../store'), build: await import('../build'),
  };
}
type M = Awaited<ReturnType<typeof load>>;

async function seedContent(seed: Seeder, m: M, u: Id): Promise<{ cam: Buffer; big: Buffer }> {
  const own = (await (await import('../../workspaceAccess')).personalWorkspace(String(u)))._id;
  const cam = bytes(600 * 1024, 1); const mixed = bytes(600 * 1024, 2); const big = bytes(Math.round(1.5 * MB), 3);
  await m.r2.putBuffer(`${BASE}/cam.webm`, cam, 'video/webm');
  await m.r2.putBuffer(`${BASE}/mixed.mp4`, mixed, 'video/mp4');
  await m.r2.putBuffer(`${BASE}/big.mov`, big, 'video/quicktime');
  for (const k of ['cut.mp4', 'clip.mp4', 'ep.mp3', 'trashed.webm']) await m.r2.putBuffer(`${BASE}/${k}`, bytes(1000, 4), 'application/octet-stream');
  const show = await seed.put(m.P.Project, { userId: u, name: '..\\evil show', recordings: [], edits: [], exports: [] });
  const take = await seed.put(m.P.Recording, { projectId: show, name: '../../etc/passwd', duration: 30, status: 'ready', tracks: [], participants: [], trackIds: [] });
  await seed.put(m.Track, { recordingId: take, type: 'video', sourceType: 'camera', sourceName: "Sam's Camera", status: 'ready', s3Key: `${BASE}/cam.webm`, size: cam.length });
  await seed.put(m.Track, { recordingId: take, type: 'video', sourceType: 'program', sourceName: 'Program', status: 'ready', s3Key: `${BASE}/mixed.mp4`, size: mixed.length });
  await seed.put(m.Track, { recordingId: take, type: 'video', sourceType: 'screen', sourceName: 'Screen', status: 'ready', s3Key: `${BASE}/big.mov` });
  await seed.put(m.Track, { recordingId: take, type: 'audio', sourceType: 'mic', sourceName: 'Lost mic', status: 'ready', s3Key: `${BASE}/not-there.m4a` });
  await seed.put(m.Transcript, { recordingId: take, language: 'en', fullText: 'hello there friend', duration: 3, generatedAt: new Date(), speakers: [{ id: 'S1', name: 'Sam' }], words: [{ start: 0, end: 0.5, text: 'hello', speaker: 'S1' }, { start: 0.6, end: 1, text: 'there', speaker: 'S1' }, { start: 1.1, end: 1.6, text: 'friend.', speaker: 'S1' }] });
  const edit = await seed.put(m.P.Edit, { projectId: show, recordingId: take, userId: u, name: 'Final cut', timeline: {}, rev: 1, duration: 3 });
  await seed.put(m.P.Export, { projectId: show, recordingId: take, editId: edit, userId: u, name: 'Final', format: 'mp4', status: 'ready', files: [{ key: `${BASE}/cut.mp4`, name: 'Final.mp4', sizeBytes: 1000, contentType: 'video/mp4' }] });
  await seed.put(m.Clip, { recordingId: take, projectId: show, userId: u, title: 'Best bit', startSec: 0, endSec: 1.2, status: 'ready', score: 80, s3Key: `${BASE}/clip.mp4` });
  await seed.put(m.Draft, { recordingId: take, userId: u, kind: 'show-notes', body: '# Notes\nGreat show.', source: 'owner' });
  await seed.put(m.Post, { workspaceId: own, userId: u, accountId: id(), platform: 'youtube', accountName: 'Chan', projectId: show, source: { kind: 'clip', id: id(), name: 'Best bit' }, status: 'published', url: 'https://youtu.be/x', sessionSealed: 'SECRET-SESSION', requestKey: 'SECRET-KEY', progress: 1, notes: [], attempts: 1, jobSeq: 1, quotaUnits: 0 });
  const trashed = await seed.put(m.P.Recording, { projectId: show, name: 'Trashed take', duration: 1, status: 'ready', tracks: [], participants: [], trackIds: [], deletedAt: new Date() });
  await seed.put(m.Track, { recordingId: trashed, type: 'video', sourceType: 'camera', sourceName: 'Trash cam', status: 'ready', s3Key: `${BASE}/trashed.webm`, size: 1000 });
  // A show they made in a team they have since left stays the team's: not in their export.
  const leftTeam = await seed.put(m.P.Project, { userId: u, workspaceId: id(), name: 'Left team show', recordings: [], edits: [], exports: [] });
  await seed.put(m.P.Recording, { projectId: leftTeam, name: 'Team take', duration: 1, status: 'ready', tracks: [], participants: [], trackIds: [] });
  await seed.put(m.Post, { workspaceId: id(), userId: u, accountId: id(), platform: 'youtube', accountName: 'Team chan', projectId: leftTeam, source: { kind: 'clip', id: id(), name: 'T' }, status: 'published', url: 'https://youtu.be/team-post', progress: 1, notes: [], attempts: 1, jobSeq: 1, quotaUnits: 0 });
  const pod = await seed.put(m.Podcast, { userId: u, slug: `chk${String(id())}`, guid: String(id()), title: 'My pod', language: 'en', type: 'episodic' });
  await seed.put(m.Episode, { podcastId: pod, userId: u, guid: String(id()), title: 'Episode one', notes: '', status: 'published', source: { kind: 'take', id: take }, media: { state: 'ready', key: `${BASE}/ep.mp3`, sizeBytes: 1000 }, chapters: [], downloads: 0 });
  return { cam, big };
}

async function fetchBytes(url: string): Promise<Buffer> {
  const r = await fetch(url);
  return Buffer.from(await r.arrayBuffer());
}

const LIMITS = { maxFiles: 1000, maxFileBytes: 50 * MB, maxTotalBytes: 50 * MB, maxRatio: 1000 };

async function partsStep(m: M, u: Id, other: Id, exportId: string, want: { cam: Buffer; big: Buffer }): Promise<void> {
  const row = await m.ContentExport.findById(exportId).lean();
  check(row?.status === 'ready' && row.parts.length === 2 && row.links.length === 1, 'ready with two parts and one large-file link', { status: row?.status, parts: row?.parts.length, links: row?.links.length, error: row?.error });
  check((row?.totals?.missing ?? 0) === 1, 'the missing file is counted', row?.totals);
  const files: ZipFile[] = [];
  for (const p of row?.parts ?? []) {
    check(await m.store.signedDownload(String(other), exportId, 'part', p.n) === null, `part ${p.n}: no link for another person`);
    const url = await m.store.signedDownload(String(u), exportId, 'part', p.n);
    const zip = url ? readPackZip(await fetchBytes(url), LIMITS) : { ok: false as const, message: 'no url' };
    check(zip.ok, `part ${p.n} opens with the strict zip reader`, zip.ok ? undefined : zip.message);
    if (!zip.ok) continue;
    check(zip.files.some((f) => f.path === 'manifest.json') && zip.files.some((f) => f.path === 'README.txt'), `part ${p.n} has the manifest and read-me`);
    files.push(...zip.files.filter((f) => f.path !== 'manifest.json' && f.path !== 'README.txt'));
    if (p.n === 1) manifestStep(zip.files);
  }
  check(files.every((f) => cleanName(f.path).ok && !f.path.includes('..') && f.path.split('/').every((s) => !s.startsWith('.'))), 'every path is safe (no .., no dot files)', files.map((f) => f.path));
  const by = (re: RegExp) => files.find((f) => re.test(f.path));
  check(Buffer.compare(by(/tracks\/Sam-s_Camera-video\.webm$/)?.data ?? Buffer.alloc(0), want.cam) === 0, 'the original camera track, byte for byte', files.map((f) => f.path));
  check(Boolean(by(/\/mixed\.mp4$/)), 'the mixed file');
  check(Boolean(by(/\/transcript\.txt$/)) && Boolean(by(/\/transcript\.srt$/)) && /WEBVTT/.test(by(/\/transcript\.vtt$/)?.data.toString() ?? ''), 'the transcript as txt, srt and vtt');
  check(by(/\/transcript\.txt$/)?.data.toString().includes('Sam: hello there friend.') ?? false, 'speaker names in the transcript');
  check(Boolean(by(/edits\/Final_cut\/Final\.mp4$/)), "the edit's export");
  check(Boolean(by(/clips\/Best_bit\.mp4$/)) && /hello/.test(by(/clips\/Best_bit\.srt$/)?.data.toString() ?? ''), 'the clip and its captions');
  check(/Great show/.test(by(/show-notes\.json$/)?.data.toString() ?? '') && Boolean(by(/writing\/show-notes\.md$/)), 'show notes as JSON and Markdown');
  const posts = by(/^posts\.json$/)?.data.toString() ?? '';
  check(posts.includes('youtu.be/x') && !posts.includes('SECRET-SESSION') && !posts.includes('SECRET-KEY'), 'posts as JSON without the sealed session or request key');
  check(Boolean(by(/^podcasts\/My_pod\/Episode_one\.mp3$/)), 'the podcast episode');
  check(!files.some((f) => /Trash/.test(f.path)), 'nothing from the Trash');
  check(!files.some((f) => /Left_team_show|Team_take/.test(f.path)) && !posts.includes('team-post'), 'nothing from a team they left (shows or posts)');
  const link = await m.store.signedDownload(String(u), exportId, 'link', 1);
  check(Boolean(link) && Buffer.compare(await fetchBytes(link!), want.big) === 0, 'the large file downloads through its own link');
}

function manifestStep(files: ZipFile[]): void {
  const raw = files.find((f) => f.path === 'manifest.json')?.data.toString() ?? '{}';
  const man = JSON.parse(raw) as { format?: string; parts?: number; files?: Array<{ path: string; part?: number; link?: number }>; missing?: Array<{ path: string }> };
  check(man.format === 'cue-content-export' && man.parts === 2, 'manifest names the format and the parts', { format: man.format, parts: man.parts });
  check((man.files ?? []).some((f) => f.link === 1 && /Screen-video\.mov$/.test(f.path)), 'manifest lists the large file as a link');
  check((man.missing ?? []).some((f) => /Lost_mic/.test(f.path)), 'manifest lists the missing file');
}

async function rulesStep(seed: Seeder, m: M, u: Id): Promise<void> {
  const again = await m.store.requestExport(String(u), 'mine');
  const other = again.ok ? await m.store.requestExport(String(u), 'mine') : again;
  check(again.ok && !other.ok && other.status === 409, 'a second request while one is being made is refused', other);
  if (again.ok) await m.ContentExport.deleteOne({ _id: again.id });
  const ws = id();
  const member = await seed.put(m.User, { name: 'Member', email: `member-${String(id())}@cue.check`, provider: 'local', currentWorkspaceId: ws });
  await seed.put(m.Workspace, { _id: ws, name: 'Team', ownerId: u, members: [{ userId: u, role: 'owner' }, { userId: member, role: 'admin' }] });
  const refused = await m.store.requestExport(String(member), 'workspace');
  check(!refused.ok && refused.status === 403, 'an admin cannot export the whole workspace', refused);
}

async function expiryStep(m: M, u: Id, exportId: string): Promise<void> {
  const row = await m.ContentExport.findById(exportId).lean();
  const early = await m.store.expireExports(new Date(Date.now() + 6 * 86_400_000));
  check(early.expired === 0, 'nothing expires before 7 days');
  await m.store.expireExports(new Date(Date.now() + 8 * 86_400_000));
  const after = await m.ContentExport.findById(exportId).lean();
  const gone = await Promise.all((row?.parts ?? []).map((p) => m.r2.objectSize(p.key)));
  check(after?.status === 'expired' && gone.every((s) => s === null), 'after 7 days the parts are deleted', { status: after?.status, gone });
  check(await m.store.signedDownload(String(u), exportId, 'part', 1) === null, 'and the links stop');
  check(await m.r2.objectSize(`${BASE}/big.mov`) !== null, 'the original behind a large-file link is not touched');
}

async function main(): Promise<void> {
  await openCheckDb('content-export-r2');
  const seed = new Seeder();
  const m = await load();
  try {
    const u = await seed.put(m.User, { name: 'Sam', email: `sam-${String(id())}@cue.check`, provider: 'local' });
    const other = await seed.put(m.User, { name: 'Other', email: `other-${String(id())}@cue.check`, provider: 'local' });
    const want = await seedContent(seed, m, u);
    const made = await m.store.requestExport(String(u), 'mine');
    check(made.ok, 'the export is asked for', made);
    if (!made.ok) return;
    check(await m.build.buildContentExport(made.id) === 'done', 'the build runs to the end');
    check(await m.build.buildContentExport(made.id) === 'skipped', 'a repeated job does nothing');
    const mails = readdirSync(outbox).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(path.join(outbox, f), 'utf8')) as { to: string; subject: string; text?: string });
    check(mails.length === 1 && /ready to download/.test(mails[0].subject) && !/X-Amz-Signature|content-exports/.test(mails[0].text ?? ''), 'one email, with no download link of its own', mails.map((x) => x.subject));
    await partsStep(m, u, other, made.id, want);
    await rulesStep(seed, m, u);
    await expiryStep(m, u, made.id);
  } finally {
    for (const k of (await m.r2.listKeys(BASE)).map((o) => o.key)) await m.r2.deleteObject(k);
    for (const r of await m.ContentExport.find({}).lean()) for (const p of r.parts) await m.r2.deleteObject(p.key);
    await seed.cleanUp();
    await closeCheckDb();
    rmSync(outbox, { recursive: true, force: true });
  }
  finish();
}

main().catch((e: unknown) => {
  process.stdout.write(`FAIL crashed ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  process.exit(1);
});
