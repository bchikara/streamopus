/**
 * The account export (services/accountExport.ts) against a real local Mongo
 * (docs/legal/DATA_RETENTION.md mismatch M5): a throwaway account with one of
 * each item; the streamed file must parse as JSON, carry every listed
 * collection, hold the seeded row in each collection the policy names, give
 * stored files a download field, and leave secrets out.
 *
 *   run:   npx tsx src/services/__checks__/account-export.check.ts
 *   needs: a local mongod on :27017. Uses a database of its own (utils/__checks__/checkDb); R2 is stubbed
 *          (links are signed locally, nothing is sent). Rows are removed at the end.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import { Seeder, check, finish, id, stubR2 } from './accountSeed';

type Id = mongoose.Types.ObjectId;

/** Collections the retention schedule said were missing from the export (M5), with the seeded count. */
const MUST_HOLD = [
  'podcasts', 'podcastEpisodes', 'quoteCards', 'assetLibrary', 'assetFolders', 'backgrounds', 'looks', 'workspaceMemberships',
  'pollsAndQa', 'whiteboards', 'supportThreads', 'markers', 'participants', 'sessionScripts', 'streamReports', 'viewerStats', 'usage', 'streamRuns',
  'slideNotes', 'captionStyles', 'clipPresets', 'editTemplates', 'mediaBins', 'setups', 'sessions', 'chatMessages', 'streamChat',
];

async function seedAll(seed: Seeder, u: Id): Promise<void> {
  const P = await import('../../models/Podcast');
  const show = await seed.put((await import('../../models/Project')).Project, { userId: u, name: 'Show' });
  const rec = await seed.put((await import('../../models/Project')).Recording, { projectId: show, userId: u, title: 'Take' });
  const s = await seed.put((await import('../../models/Session')).default, { userId: u, title: 'Hosted', shareToken: `check-${String(id())}` });
  const pod = await seed.put(P.Podcast, { userId: u, title: 'Pod', slug: `pod-${String(id())}`, coverKey: 'uploads/podcast/c.jpg' });
  await seed.put(P.PodcastEpisode, { podcastId: pod, userId: u, title: 'Ep 1', guid: `guid-${String(id())}`, transcript: { srtKey: 'uploads/podcast/e.srt' } });
  await seed.put((await import('../../models/QuoteCard')).QuoteCard, {
    userId: u, projectId: show, recordingId: rec, text: 'A line', png: { s3Key: 'uploads/quote-cards/x.png' }, video: { status: 'none' },
  });
  const A = await import('../../models/Asset');
  await seed.put(A.Asset, { userId: u, src: `/api/setups/assets/${String(id())}.jpg`, kind: 'image', name: 'Pic' });
  await seed.put(A.AssetFolder, { userId: u, name: 'Folder' });
  await seed.put((await import('../../models/Background')).default, { userId: u, url: '/uploads/backgrounds/b.jpg' });
  await seed.put((await import('../../models/LookFile')).LookFile, { userId: u, name: 'Warm', levels: Buffer.from([1, 2, 3]) });
  await seed.put((await import('../../models/Workspace')).Workspace, { name: 'Team', ownerId: id(), members: [{ userId: u, role: 'editor', joinedAt: new Date() }] });
  await seed.put((await import('../../models/Interaction')).default, { sessionId: s, polls: [] });
  await seed.put((await import('../../models/Whiteboard')).default, { sessionId: s, pages: [] });
  await seed.put((await import('../../models/SupportThread')).SupportThread, { userId: u, messages: [{ from: 'person', body: 'help' }], teamNotifiedAt: new Date() });
  await seed.put((await import('../../models/Marker')).default, { sessionId: s, takeId: 't', userId: u });
  await seed.put((await import('../../models/Participant')).default, { sessionId: s, userId: id(), email: 'guest@example.invalid' });
  await seed.put((await import('../../models/UserSessionScript')).default, { sessionId: s, userId: u, content: 'notes' });
  await seed.put((await import('../../models/StreamReport')).StreamReport, { sessionId: String(s), startedAt: new Date(), endedAt: new Date() });
  await seed.put((await import('../../models/ViewerStats')).ViewerStats, { sessionId: String(s), userId: u, startedAt: new Date(), endedAt: new Date(), dests: [{ key: 'cue-watch', label: 'Cue watch page', status: 'counting', points: [{ at: 0, n: 3 }] }] });
  const U = await import('../../models/Usage');
  await seed.put(U.Usage, { userId: u, period: '2026-11' });
  await seed.put(U.StreamRun, { userId: u, egressId: `eg-${String(id())}` });
  await seed.put((await import('../../models/SlideNote')).default, { src: `/api/setups/assets/${String(id())}.jpg`, text: 'note', userId: u });
  await seed.put((await import('../../models/CaptionStyle')).default, { userId: u, name: 'Bold' });
  await seed.put((await import('../../models/ClipPreset')).ClipPreset, { userId: u, name: 'Short' });
  await seed.put((await import('../../models/EditTemplate')).EditTemplate, { userId: u, name: 'Look' });
  await seed.put((await import('../../models/MediaFolder')).MediaFolder, { userId: u, projectId: show, name: 'Bin' });
  await seed.put((await import('../../models/Setup')).default, { userId: u, name: 'Kit', destinations: [{ platform: 'youtube', keyCipher: 'SECRET-CIPHER', keyLast4: 'abcd' }] });
  await seed.put((await import('../../models/ChatMessage')).default, { sessionId: s, userId: u, message: 'hi' });
  await seed.put((await import('../../models/StreamChatMessage')).StreamChatMessage, { sessionId: s, userId: u, takeId: 't', takeMs: 1, mid: `m-${String(id())}`, platform: 'youtube', author: 'Viewer', text: 'hi', at: new Date() });
}

async function run(userId: string): Promise<{ text: string; chunks: number; found: boolean }> {
  const { writeAccountExport } = await import('../accountExport');
  let text = '';
  let chunks = 0;
  const found = await writeAccountExport(userId, (c) => { text += c; chunks++; });
  return { text, chunks, found };
}

async function main(): Promise<void> {
  await openCheckDb('account-export');
  stubR2();
  const seed = new Seeder();
  const u = id();
  try {
    await seed.put((await import('../../models/User')).default, { _id: u, name: 'Export Check', email: `export-${String(u)}@example.invalid`, password: 'HASHED-SECRET', provider: 'local' });
    await seedAll(seed, u);
    const { SECTIONS } = await import('../accountExportSections');
    const { text, chunks, found } = await run(String(u));
    check(found && chunks >= 1, 'export written', { found, chunks });
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(text) as Record<string, unknown>; check(true, 'parses'); } catch (e) { check(false, 'export is valid JSON', (e as Error).message); }
    for (const s of SECTIONS) check(s.name in data, `collection listed: ${s.name}`);
    for (const name of MUST_HOLD) check(Array.isArray(data[name]) && (data[name] as unknown[]).length >= 1, `holds the seeded row: ${name}`, data[name]);
    const cards = (data.quoteCards as Array<Record<string, unknown>> | undefined) ?? [];
    check(cards.length > 0 && 'png_s3KeyDownload' in cards[0], 'quote card carries a download field');
    const lib = (data.assetLibrary as Array<Record<string, unknown>> | undefined) ?? [];
    check(lib.length > 0 && 'download' in lib[0], 'library file carries a download field');
    check(!text.includes('HASHED-SECRET') && !text.includes('SECRET-CIPHER'), 'password hash and stream key left out');
    check(!text.includes('"levels"') && !text.includes('teamNotifiedAt'), 'binary look data and support internals left out');
    const limits = data.limits as { truncated?: unknown[]; skipped?: unknown[] } | undefined;
    check(Array.isArray(limits?.truncated) && limits?.truncated.length === 0 && limits?.skipped?.length === 0, 'within limits', limits);
    const membership = (data.workspaceMemberships as Array<Record<string, unknown>>)?.[0];
    check(membership?.role === 'editor' && membership?.owner === false, 'membership shows the role', membership);
    check(!(await run(String(id()))).found, 'unknown account writes nothing');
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
