/**
 * The media bin against a real local Mongo (../folders.ts, ../items.ts, ../../editSources.ts): folders made,
 * renamed, deleted (media kept), an item in one folder at a time, another account's folder or show reading as
 * missing, the edits that use an upload, renaming only uploads, and adding from the owner's other shows (never
 * another account's).
 *
 *   run:   npx tsx src/services/mediaBin/__checks__/media-bin-folders.check.ts
 *   needs: a local mongod on :27017 (a database of its own, utils/__checks__/checkDb). Uses throwaway ids and removes what it made at the end.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const id = () => new mongoose.Types.ObjectId();
const me = id();
const other = id();
const [showA, showB, showC] = [id(), id(), id()];
const [take, upload, picture, inB, inC] = [id(), id(), id(), id(), id()];
const [editMain, editUsing] = [id(), id()];

async function seed(): Promise<void> {
  const { Project, Recording, Edit } = await import('../../../models/Project');
  const now = new Date();
  await Project.collection.insertMany([
    { _id: showA, userId: me, name: 'E2E bin show A', recordings: [], edits: [], exports: [], createdAt: now, updatedAt: now },
    { _id: showB, userId: me, name: 'E2E bin show B', recordings: [], edits: [], exports: [], createdAt: now, updatedAt: new Date(now.getTime() + 1000) },
    { _id: showC, userId: other, name: 'E2E bin show C', recordings: [], edits: [], exports: [], createdAt: now, updatedAt: now },
  ]);
  const rec = (_id: mongoose.Types.ObjectId, projectId: mongoose.Types.ObjectId, name: string, upload: boolean) => ({
    _id, projectId, name, duration: 10, participants: [], trackIds: [], tracks: [], status: 'ready', createdAt: now, updatedAt: now,
    ...(upload ? { prep: { state: 'ready', editable: true } } : {}),
  });
  await Recording.collection.insertMany([
    rec(take, showA, 'Studio take', false), rec(upload, showA, 'Drone.mp4', true), { ...rec(picture, showA, 'Logo', false), still: { width: 10, height: 10 } },
    rec(inB, showB, 'B roll', true), rec(inC, showC, 'Not mine', true),
  ]);
  await Edit.collection.insertMany([
    { _id: editMain, projectId: showA, recordingId: take, userId: me, name: 'E2E bin edit', timeline: { sources: [] }, createdAt: now, updatedAt: now },
    { _id: editUsing, projectId: showB, recordingId: inB, userId: me, name: 'E2E bin uses B', timeline: { sources: [{ id: String(upload), at: 100000, dur: 10 }] }, createdAt: now, updatedAt: now },
  ]);
}

async function folderChecks(): Promise<void> {
  const f = await import('../folders');
  const { MediaFolder } = await import('../../../models/MediaFolder');
  const a = await f.createFolder(me, showA);
  const b = await f.createFolder(me, showA, '  Interviews  ');
  check('id' in a && a.name === 'New folder' && 'id' in b && b.name === 'Interviews', 'folders made: a default name, a given one trimmed', [a, b]);
  if (!('id' in a) || !('id' in b)) return;
  check('id' in (await f.createFolder(me, showA)) && (await f.listFolders(me, showA)).map((x) => x.name).join('|') === 'New folder|Interviews|New folder 2', 'listed oldest first; third is "New folder 2"');
  check('refused' in (await f.createFolder(me, showA, '   ')), 'a blank name is refused');
  const renamed = await f.renameFolder(me, showA, a.id, 'B-roll');
  check('id' in renamed && renamed.name === 'B-roll', 'renamed');
  check('refused' in (await f.renameFolder(other, showA, a.id, 'Mine now')) && 'refused' in (await f.deleteFolder(other, showA, a.id)), 'another account cannot rename or delete it');
  check('refused' in (await f.renameFolder(me, showB, a.id, 'x')), 'a folder of another show reads as missing');

  check('folderId' in (await f.moveToFolder(me, showA, String(upload), a.id)), 'upload moved into a folder');
  await f.moveToFolder(me, showA, String(upload), b.id);
  const both = await f.listFolders(me, showA);
  check(both.find((x) => x.id === a.id)?.items.length === 0 && both.find((x) => x.id === b.id)?.items[0] === String(upload), 'in one folder at a time');
  check('refused' in (await f.moveToFolder(me, showA, String(inC), b.id)) && 'refused' in (await f.moveToFolder(me, showA, String(inB), b.id)), 'media of another show or account cannot be moved in');
  check('refused' in (await f.moveToFolder(me, showA, String(upload), String(id()))), 'into a folder that does not exist');
  await f.moveToFolder(me, showA, String(take), b.id);
  const gone = await f.deleteFolder(me, showA, b.id);
  check('moved' in gone && gone.moved === 2, 'deleting the folder moves its two items out', gone);
  const { Recording } = await import('../../../models/Project');
  check((await Recording.countDocuments({ _id: { $in: [upload, take] } })) === 2, 'and deletes no media');
  check((await MediaFolder.countDocuments({ projectId: showA })) === 2, 'the other folders stay');
  await f.moveToFolder(me, showA, String(upload), a.id);
  check('folderId' in (await f.moveToFolder(me, showA, String(upload), null)) && (await f.listFolders(me, showA)).every((x) => x.items.length === 0), 'moved back to the top level');
}

async function itemChecks(): Promise<void> {
  const items = await import('../items');
  const using = await items.editsUsing(me, upload);
  check(using.length === 1 && using[0].name === 'E2E bin uses B', 'an upload used by an edit of another show is found', using);
  check((await items.editsUsing(me, take)).some((e) => e.name === 'E2E bin edit'), 'an edit made from a recording uses it');
  check((await items.editsUsing(me, picture)).length === 0, 'an unused picture is used by nothing');
  check((await items.editsUsing(other, upload)).length === 0, 'another account sees no use');

  const r = await items.renameUpload(showA, String(upload), '  Drone over the bay ');
  check('name' in r && r.name === 'Drone over the bay', 'an upload is renamed');
  const t = await items.renameUpload(showA, String(take), 'New');
  check('status' in t && t.status === 409, 'a studio take is not renamed here');
  const w = await items.renameUpload(showA, String(inB), 'New');
  check('status' in w && w.status === 404, 'a file of another show is not renamed through this show');

  const shows = await items.otherShows(me, showA);
  check(shows.length === 1 && shows[0].id === String(showB) && shows[0].count === 1, 'other shows: the owner\'s, with a count, never another account\'s', shows);
  check(String(await items.ownedShow(me, String(showB))) === String(showB) && (await items.ownedShow(me, String(showC))) === null, 'owned show checked');
}

async function sourceChecks(): Promise<void> {
  const s = await import('../../editSources');
  const { ownedRecording } = await import('../../editSource');
  const main = await ownedRecording(String(take), String(me));
  check(main !== null, 'the take is the owner\'s');
  if (!main) return;
  check((await s.ownerShows(main, String(me))).map(String).sort().join() === [showA, showB].map(String).sort().join(), 'the owner\'s shows are A and B');
  check((await s.oneSource(main, String(inB), { userId: String(me) })) !== null, 'a file of the owner\'s other show can be added (a reference)');
  check((await s.oneSource(main, String(inC), { userId: String(me) })) === null, 'a file of another account cannot');
  const bin = await s.binOf(main, showB);
  check(bin.length === 1 && bin[0].id === String(inB) && bin[0].upload && !bin[0].own, 'another show\'s bin lists its files as uploads', bin);
  const here = await s.binOf(main);
  check(here.find((i) => i.id === String(take))?.upload === false && here.find((i) => i.id === String(picture))?.upload === true, 'takes are not uploads; pictures are');
}

async function main(): Promise<void> {
  await openCheckDb('media-bin-folders');
  const { Project, Recording, Edit } = await import('../../../models/Project');
  const { MediaFolder } = await import('../../../models/MediaFolder');
  try {
    await seed();
    await folderChecks();
    await itemChecks();
    await sourceChecks();
  } finally {
    await Promise.all([
      Project.deleteMany({ _id: { $in: [showA, showB, showC] } }),
      Recording.deleteMany({ _id: { $in: [take, upload, picture, inB, inC] } }),
      Edit.deleteMany({ _id: { $in: [editMain, editUsing] } }),
      MediaFolder.deleteMany({ projectId: { $in: [showA, showB, showC] } }),
    ]);
    await closeCheckDb();
  }
}

main().catch((error: Error) => { failed++; process.stdout.write(`FAIL ${error.message}\n`); }).finally(() => {
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
});
