/**
 * Deletion paths against a real local Mongo (docs/legal/DATA_RETENTION.md,
 * mismatches M1 to M6): a throwaway account with one of each item, then
 *  - deleting a recording removes its quote cards and asks R2 to delete their PNG and video (M1);
 *  - deleting a session removes its chat, participant rows, markers, personal scripts,
 *    polls, whiteboards, meeting notes and stream reports (M3, M4);
 *  - deleting a setup removes the notes of slides no other setup or template shows (M6);
 *  - deleting the account leaves no row of it anywhere: quote cards (and files), support
 *    threads, stream reports, slide notes, sign-ins, imports, phone links and the rest (M1 to M6).
 *
 *   run:   npx tsx src/services/__checks__/data-deletion.check.ts
 *   needs: a local mongod on :27017. Uses a database of its own (utils/__checks__/checkDb); R2 is stubbed
 *          (no network) and Redis is replaced by an in-process store. Leftovers are removed at the end.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import { Seeder, check, finish, id, stubR2, type Coll } from './accountSeed';

type Id = mongoose.Types.ObjectId;
const SLIDE = (n: string) => `/api/setups/assets/${n}.jpg`;

async function models() {
  return {
    User: (await import('../../models/User')).default,
    Project: (await import('../../models/Project')).Project,
    Recording: (await import('../../models/Project')).Recording,
    Session: (await import('../../models/Session')).default,
    QuoteCard: (await import('../../models/QuoteCard')).QuoteCard,
    ChatMessage: (await import('../../models/ChatMessage')).default,
    StreamChatMessage: (await import('../../models/StreamChatMessage')).StreamChatMessage,
    Participant: (await import('../../models/Participant')).default,
    Marker: (await import('../../models/Marker')).default,
    UserSessionScript: (await import('../../models/UserSessionScript')).default,
    StreamReport: (await import('../../models/StreamReport')).StreamReport,
    ViewerStats: (await import('../../models/ViewerStats')).ViewerStats,
    Interaction: (await import('../../models/Interaction')).default,
    Whiteboard: (await import('../../models/Whiteboard')).default,
    Meeting: (await import('../../models/Meeting')).default,
    Setup: (await import('../../models/Setup')).default,
    SlideNote: (await import('../../models/SlideNote')).default,
    SupportThread: (await import('../../models/SupportThread')).SupportThread,
    RefreshToken: (await import('../../models/RefreshToken')).default,
    UrlImport: (await import('../../models/UrlImport')).UrlImport,
    PhoneUpload: (await import('../../models/PhoneUpload')).PhoneUpload,
    Usage: (await import('../../models/Usage')).Usage,
    StreamRun: (await import('../../models/Usage')).StreamRun,
    Asset: (await import('../../models/Asset')).Asset,
    LookFile: (await import('../../models/LookFile')).LookFile,
    CaptionStyle: (await import('../../models/CaptionStyle')).default,
    ClipPreset: (await import('../../models/ClipPreset')).ClipPreset,
    EditTemplate: (await import('../../models/EditTemplate')).EditTemplate,
    MediaFolder: (await import('../../models/MediaFolder')).MediaFolder,
    Podcast: (await import('../../models/Podcast')).Podcast,
    Workspace: (await import('../../models/Workspace')).Workspace,
  };
}
type M = Awaited<ReturnType<typeof models>>;

const card = (u: Id, projectId: Id, recordingId: Id, name: string) => ({
  userId: u, projectId, recordingId, startSec: 0, endSec: 1, text: 'A line', speaker: 'Sam', show: 'Show',
  png: { s3Key: `uploads/quote-cards/${name}.png` }, video: { status: 'ready', file: { s3Key: `uploads/quote-cards/${name}.mp4` } },
});

/** One of each session-held row, for session `s` hosted by someone; `by` wrote them. */
async function seedSessionRows(seed: Seeder, m: M, s: Id, by: Id): Promise<void> {
  await seed.put(m.ChatMessage, { sessionId: s, userId: by, message: 'hi' });
  await seed.put(m.StreamChatMessage, { sessionId: s, userId: by, takeId: `take-${String(s)}`, takeMs: 1, mid: `m-${String(id())}`, platform: 'twitch', author: 'Viewer', text: 'hello', at: new Date() });
  await seed.put(m.Participant, { sessionId: s, userId: by, email: 'guest@example.invalid', userAgent: 'UA' });
  await seed.put(m.Marker, { sessionId: s, takeId: `take-${String(s)}`, userId: by, atMs: 1 });
  await seed.put(m.UserSessionScript, { sessionId: s, userId: by, content: 'my notes' });
  await seed.put(m.StreamReport, { sessionId: String(s), startedAt: new Date(), endedAt: new Date(), destinations: [{ platform: 'youtube', host: 'a.example' }] });
  await seed.put(m.ViewerStats, { sessionId: String(s), userId: by, startedAt: new Date(), readings: [{ d: 'cue-watch', at: 0, n: 2 }] });
  await seed.put(m.Interaction, { sessionId: s, polls: [] });
  await seed.put(m.Whiteboard, { sessionId: s, pages: [] });
  await seed.put(m.Meeting, { sessionId: s, userId: by, lines: [] });
}

async function sessionRowsLeft(m: M, s: Id): Promise<Record<string, number>> {
  const q = { sessionId: s };
  return {
    chat: await m.ChatMessage.countDocuments(q), streamChat: await m.StreamChatMessage.countDocuments(q), participants: await m.Participant.countDocuments(q),
    markers: await m.Marker.countDocuments(q), scripts: await m.UserSessionScript.countDocuments(q),
    streamReports: await m.StreamReport.countDocuments({ sessionId: String(s) }),
    viewerStats: await m.ViewerStats.countDocuments({ sessionId: String(s) }), polls: await m.Interaction.countDocuments(q),
    boards: await m.Whiteboard.countDocuments(q), meetings: await m.Meeting.countDocuments(q),
  };
}
const empty = (counts: Record<string, number>) => Object.values(counts).every((n) => n === 0);

async function recordingStep(seed: Seeder, m: M, r2: { deleted: Set<string> }, u: Id, project: Id): Promise<void> {
  const sid = id();
  const rec = await seed.put(m.Recording, { projectId: project, userId: u, title: 'Take 1', sessionId: sid, tempRecordingId: 'take-a' });
  // Viewer chat saved with this take and with another take of the same session.
  await seed.put(m.StreamChatMessage, { sessionId: sid, userId: u, takeId: 'take-a', takeMs: 5, mid: 'a1', platform: 'youtube', author: 'V', text: 'x', at: new Date() });
  await seed.put(m.StreamChatMessage, { sessionId: sid, userId: u, takeId: 'take-b', takeMs: 5, mid: 'b1', platform: 'youtube', author: 'V', text: 'y', at: new Date() });
  await seed.put(m.QuoteCard, card(u, project, rec, 'rec1'));
  const { purgeRecordingData } = await import('../recordingPurge');
  await purgeRecordingData({ _id: rec, tempRecordingId: 'take-a' });
  check(await m.StreamChatMessage.countDocuments({ sessionId: sid, takeId: 'take-a' }) === 0, 'recording delete removes the stream chat saved with that take');
  check(await m.StreamChatMessage.countDocuments({ sessionId: sid, takeId: 'take-b' }) === 1, 'another take\'s stream chat is kept');
  check(await m.QuoteCard.countDocuments({ recordingId: rec }) === 0, 'M1 recording delete removes its quote cards');
  check(r2.deleted.has('uploads/quote-cards/rec1.png') && r2.deleted.has('uploads/quote-cards/rec1.mp4'), 'M1 recording delete asks R2 to delete the card PNG and video', [...r2.deleted]);
}

async function sessionStep(seed: Seeder, m: M, u: Id, guest: Id): Promise<void> {
  const s = await seed.put(m.Session, { userId: u, title: 'One session', shareToken: `check-${String(id())}` });
  await seedSessionRows(seed, m, s, guest);
  check(!empty(await sessionRowsLeft(m, s)), 'session rows seeded');
  const { purgeSessionData } = await import('../sessionPurge');
  await purgeSessionData([s]);
  const left = await sessionRowsLeft(m, s);
  check(empty(left), 'M3/M4 session delete removes chat, participants, markers, scripts, polls, boards, meetings, stream reports', left);
}

async function setupStep(seed: Seeder, m: M, u: Id): Promise<void> {
  const only = SLIDE(`only-${String(id())}`);
  const shared = SLIDE(`shared-${String(id())}`);
  const a = await seed.put(m.Setup, { userId: u, name: 'A', scenes: [{ layers: [{ props: { srcs: `${only}|${shared}` } }] }] });
  await seed.put(m.Setup, { userId: u, name: 'B', scenes: [{ layers: [{ props: { srcs: shared } }] }] });
  await seed.put(m.SlideNote, { src: only, text: 'only here' });
  await seed.put(m.SlideNote, { src: shared, text: 'used elsewhere' });
  const doc = await m.Setup.findById(a).lean();
  await m.Setup.deleteOne({ _id: a });
  const { deleteNotesOfSetup } = await import('../slideNotes');
  await deleteNotesOfSetup(doc as unknown as { _id: unknown; userId?: unknown });
  check(await m.SlideNote.countDocuments({ src: only }) === 0, 'M6 setup delete removes notes of its own slides');
  check(await m.SlideNote.countDocuments({ src: shared }) === 1, 'M6 notes of a slide another setup shows are kept');
}

/** Everything the account deletion must leave nothing of, by owner. */
function byOwner(m: M): Array<[string, Coll & { countDocuments: (q: object) => Promise<number> }]> {
  return [
    ['quote cards', m.QuoteCard], ['support threads', m.SupportThread], ['slide notes', m.SlideNote], ['sign-ins', m.RefreshToken],
    ['url imports', m.UrlImport], ['phone links', m.PhoneUpload], ['usage', m.Usage], ['stream runs', m.StreamRun],
    ['assets', m.Asset], ['looks', m.LookFile], ['caption styles', m.CaptionStyle], ['clip presets', m.ClipPreset],
    ['edit templates', m.EditTemplate], ['media bins', m.MediaFolder], ['podcasts', m.Podcast], ['chat', m.ChatMessage], ['stream chat', m.StreamChatMessage],
    ['participants', m.Participant], ['markers', m.Marker], ['scripts', m.UserSessionScript], ['sessions', m.Session],
    ['setups', m.Setup], ['shows', m.Project], ['meetings', m.Meeting], ['viewer stats', m.ViewerStats],
  ] as unknown as Array<[string, Coll & { countDocuments: (q: object) => Promise<number> }]>;
}

async function seedOwnRows(seed: Seeder, m: M, u: Id): Promise<string> {
  const slide = SLIDE(`acct-${String(id())}`);
  await seed.put(m.SupportThread, { userId: u, messages: [{ from: 'person', body: 'help' }], status: 'open' });
  await seed.put(m.SlideNote, { src: SLIDE(`typed-${String(id())}`), text: 'typed', userId: u });
  await seed.put(m.SlideNote, { src: slide, text: 'library slide, no owner on the note' });
  await seed.put(m.Asset, { userId: u, src: slide, kind: 'image', name: 'Deck page 1' });
  await seed.put(m.RefreshToken, { userId: u, hash: String(id()), expiresAt: new Date(Date.now() + 3600e3) });
  await seed.put(m.UrlImport, { userId: u, url: 'https://example.invalid/a.mp4' });
  await seed.put(m.PhoneUpload, { userId: u, tokenHash: String(id()), expiresAt: new Date(Date.now() + 3600e3) });
  await seed.put(m.Usage, { userId: u, period: '2026-11' });
  await seed.put(m.StreamRun, { userId: u, startedAt: new Date() });
  await seed.put(m.LookFile, { userId: u, name: 'Warm' });
  await seed.put(m.CaptionStyle, { userId: u, name: 'Bold' });
  await seed.put(m.ClipPreset, { userId: u, name: 'Short' });
  await seed.put(m.EditTemplate, { userId: u, name: 'Look' });
  await seed.put(m.MediaFolder, { userId: u, name: 'Bin' });
  await seed.put(m.Podcast, { userId: u, title: 'Pod', slug: `pod-${String(id())}`, coverKey: 'uploads/podcast/cover-del.jpg' });
  await seed.put(m.Workspace, { name: 'Mine', ownerId: u, personalOf: u, members: [{ userId: u, role: 'owner', joinedAt: new Date() }] });
  return slide;
}

async function accountStep(seed: Seeder, m: M, r2: { deleted: Set<string> }, u: Id, other: Id, project: Id): Promise<void> {
  const rec = await seed.put(m.Recording, { projectId: project, userId: u, title: 'Take 2' });
  await seed.put(m.QuoteCard, card(u, project, rec, 'acct-show'));
  await seed.put(m.QuoteCard, card(u, id(), id(), 'acct-stray'));
  const hosted = await seed.put(m.Session, { userId: u, title: 'Hosted', shareToken: `check-${String(id())}` });
  await seedSessionRows(seed, m, hosted, other);
  const foreign = await seed.put(m.Session, { userId: other, title: 'Someone else', shareToken: `check-${String(id())}` });
  await seedSessionRows(seed, m, foreign, u);
  const librarySlide = await seedOwnRows(seed, m, u);

  const { deleteAccountWithContents } = await import('../accountDeletion');
  const result = await deleteAccountWithContents(String(u));
  check(Boolean(result), 'account deletion ran', result);
  check(await m.User.countDocuments({ _id: u }) === 0, 'account row gone');
  for (const [name, model] of byOwner(m)) check(await model.countDocuments({ userId: u }) === 0, `account delete leaves no ${name}`);
  check(await m.Workspace.countDocuments({ personalOf: u }) === 0, 'personal workspace gone');
  check(await m.SlideNote.countDocuments({ src: librarySlide }) === 0, 'M6 notes on the library slides go with the account');
  check(await m.QuoteCard.countDocuments({ recordingId: rec }) === 0, 'M1 quote cards on the shows go');
  const keys = ['acct-show', 'acct-stray'].flatMap((n) => [`uploads/quote-cards/${n}.png`, `uploads/quote-cards/${n}.mp4`]);
  check(keys.every((k) => r2.deleted.has(k)), 'M1 account delete asks R2 to delete every card file', keys.filter((k) => !r2.deleted.has(k)));
  const hostedLeft = await sessionRowsLeft(m, hosted);
  check(empty(hostedLeft), 'M2-M4 hosted session rows go with the account', hostedLeft);
  const foreignLeft = await sessionRowsLeft(m, foreign);
  check(foreignLeft.chat === 0 && foreignLeft.participants === 0 && foreignLeft.markers === 0 && foreignLeft.scripts === 0,
    'their rows in someone else\'s session go', foreignLeft);
  check(foreignLeft.streamReports === 1 && foreignLeft.polls === 1, 'the other host\'s own session data stays', foreignLeft);
}

async function main(): Promise<void> {
  await openCheckDb('data-deletion');
  const r2 = stubR2();
  const { setStudioStoreForChecks, memoryStore } = await import('../studioStore');
  setStudioStoreForChecks(memoryStore());
  const m = await models();
  const seed = new Seeder();
  const u = id();
  const other = id();
  try {
    await seed.put(m.User, { _id: u, name: 'Deletion Check', email: `deletion-${String(u)}@example.invalid`, provider: 'local' });
    await seed.put(m.User, { _id: other, name: 'Other Host', email: `deletion-${String(other)}@example.invalid`, provider: 'local' });
    const project = await seed.put(m.Project, { userId: u, name: 'Show' });
    await recordingStep(seed, m, r2, u, project);
    await sessionStep(seed, m, u, other);
    await setupStep(seed, m, u);
    await accountStep(seed, m, r2, u, other, project);
  } finally {
    await seed.cleanUp();
    await closeCheckDb();
  }
  finish();
}

main().catch((e: unknown) => {
  process.stdout.write(`FAIL crashed ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  process.exit(1);
});
