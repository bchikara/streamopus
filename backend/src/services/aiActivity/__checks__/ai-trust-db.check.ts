/**
 * AI trust (ux-ai-trust) against a real Mongo, through the services:
 *  - Engager autopilot needs its warning accepted; a stored switch without it counts as off;
 *  - voice clones: someone else's track as "mine" and a missing checkbox are refused; one's own
 *    voice with the ticked statement is consented; someone else's waits for spoken consent on a
 *    single-use link sent only to them, refused to the maker and anyone else, is refused by the
 *    gate until then, and the recording is kept with it; a voice whose owner has no account is blocked;
 *  - the AI activity log lists clips proposed, posts drafted (with who approved) and replies
 *    drafted; a viewer sees no undo and no replies; undo unschedules, rejects, deletes on YouTube
 *    (the stub platform), refuses Instagram (no delete API) and dismisses a reply draft;
 *  - a trashed take's scheduled post is held, released on restore, cancelled on delete forever,
 *    and one made while it is in the Trash is held at send time;
 *  - a producer ending the show puts one recap line in the host's inbox.
 *
 *   run:   npx tsx src/services/aiActivity/__checks__/ai-trust-db.check.ts
 *   needs: a local mongod (a database of its own, utils/__checks__/checkDb) and Redis (publish
 *          queue). R2 is stubbed; platforms answer through the in-process stub.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { Seeder, check, finish, id, stubR2 } from '../../__checks__/accountSeed';

type Id = mongoose.Types.ObjectId;

async function load() {
  const P = await import('../../../models/Project');
  return {
    User: (await import('../../../models/User')).default, Workspace: (await import('../../../models/Workspace')).Workspace,
    Project: P.Project, Recording: P.Recording, Track: (await import('../../../models/Track')).Track, Clip: (await import('../../../models/Clip')).Clip,
    Session: (await import('../../../models/Session')).default, Notification: (await import('../../../models/Notification')).Notification,
    SocialAccount: (await import('../../../models/SocialAccount')).SocialAccount, SocialPost: (await import('../../../models/SocialPost')).SocialPost,
    PublisherDraft: (await import('../../../models/PublisherDraft')).PublisherDraft, VoiceClone: (await import('../../../models/VoiceClone')).VoiceClone,
    Engage: await import('../../../models/EngageComment'), seal: (await import('../../../utils/secretBox')).seal,
    scopes: (await import('../../social/oauth')).PURPOSE_SCOPES, stub: await import('../../social/stub/fakePlatforms'),
    list: await import('../list'), undo: await import('../undo'), voices: await import('../../voiceClone/voices'), consent: await import('../../voiceClone/consent'),
    engage: await import('../../engage/inbox'), autopilot: await import('../../engage/autopilot'), moves: await import('../../trash/moves'),
    purge: await import('../../trash/purge'), runPost: await import('../../social/runPost'), recap: await import('../../recap/hostRecapNotice'),
  };
}
type M = Awaited<ReturnType<typeof load>>;

interface W { owner: Id; editor: Id; viewer: Id; guest: Id; ws: Id; show: Id; take: Id; ownTrack: Id; guestTrack: Id; noAccountTrack: Id; clip: Id; yt: Id; ig: Id }

async function world(seed: Seeder, m: M): Promise<W> {
  const [owner, editor, viewer, guest, ws] = [id(), id(), id(), id(), id()];
  for (const [u, n] of [[owner, 'Owner'], [editor, 'Editor'], [viewer, 'Viewer'], [guest, 'Guest']] as Array<[Id, string]>) {
    await seed.put(m.User, { _id: u, name: n, email: `${n.toLowerCase()}-${String(u)}@cue.check`, provider: 'local', currentWorkspaceId: ws });
  }
  await seed.put(m.Workspace, { _id: ws, name: 'Team', ownerId: owner, members: [{ userId: owner, role: 'owner' }, { userId: editor, role: 'editor' }, { userId: viewer, role: 'viewer' }, { userId: guest, role: 'viewer' }] });
  const show = await seed.put(m.Project, { userId: owner, workspaceId: ws, name: 'Show', recordings: [], edits: [], exports: [] });
  const take = await seed.put(m.Recording, { projectId: show, name: 'Take one', duration: 60, status: 'ready', tracks: [], participants: [], trackIds: [], deletedAt: null });
  await m.Project.updateOne({ _id: show }, { $set: { recordings: [take] } });
  const ownTrack = await seed.put(m.Track, { recordingId: take, participantId: owner, type: 'audio', sourceType: 'microphone', status: 'ready', s3Key: 'uploads/check/own.wav', size: 1000 });
  const guestTrack = await seed.put(m.Track, { recordingId: take, participantId: guest, type: 'audio', sourceType: 'microphone', status: 'ready', s3Key: 'uploads/check/guest.wav', size: 1000 });
  const noAccountTrack = await seed.put(m.Track, { recordingId: take, participantId: id(), type: 'audio', sourceType: 'microphone', status: 'ready', s3Key: 'uploads/check/stranger.wav', size: 1000 });
  const clip = await seed.put(m.Clip, { recordingId: take, projectId: show, userId: owner, startSec: 1, endSec: 30, title: 'Best bit', score: 88, status: 'ready', s3Key: 'clips/check/c.mp4', size: 1000, detectorVersion: 'check' });
  const acc = (platform: 'youtube' | 'instagram') => seed.put(m.SocialAccount, {
    workspaceId: ws, userId: owner, platform, externalId: `${platform}-${process.pid}`, name: `${platform} account`, handle: 'me', status: 'connected',
    accessSealed: m.seal(`stub-${platform}-access-1`, 'platform-tokens'), expiresAt: new Date(Date.now() + 3600_000), scopes: m.scopes[platform].publish ?? [],
  });
  return { owner, editor, viewer, guest, ws, show, take, ownTrack, guestTrack, noAccountTrack, clip, yt: await acc('youtube'), ig: await acc('instagram') };
}

async function engagerStep(m: M, w: W): Promise<void> {
  const accountId = String(w.yt);
  await m.SocialAccount.updateOne({ _id: w.yt }, { $set: { scopes: [...(m.scopes.youtube.publish ?? []), ...(m.scopes.youtube.engage ?? [])] } });
  let refused = 0;
  await m.engage.updateSettings(String(w.owner), accountId, { autopilot: { on: true } }).catch((e: { status?: number }) => { refused = e.status ?? 0; });
  check(refused === 400, 'Engager autopilot needs its warning accepted', refused);
  await m.engage.updateSettings(String(w.owner), accountId, { autopilot: { on: true, acknowledge: true } });
  const row = await m.Engage.EngageSettings.findOne({ accountId: w.yt }).lean();
  check(Boolean(row && m.autopilot.autopilotOn(row)), 'accepted, autopilot is on');
  check(!m.autopilot.autopilotOn({ autopilot: { on: true, categories: ['praise'], dailyCap: 1, day: '', sent: 0 } }), 'a switch stored without the warning counts as off');
  await m.Engage.EngageSettings.deleteOne({ accountId: w.yt });
}

async function voiceStep(m: M, w: W, r2: { sent: number }): Promise<void> {
  const owner = String(w.owner);
  const base = { recordingId: String(w.take), name: 'My voice' };
  const asMine = await m.voices.createVoice(owner, { ...base, trackId: String(w.guestTrack), whose: 'mine', consent: { agree: true, signedName: 'Owner' } });
  check(!asMine.ok && asMine.status === 403 && asMine.code === 'not-own-voice', 'someone else\'s track is never cloned on the own-voice checkbox', asMine);
  const noBox = await m.voices.createVoice(owner, { ...base, trackId: String(w.ownTrack), whose: 'mine', consent: { agree: false, signedName: 'Owner' } });
  check(!noBox.ok && noBox.status === 403 && noBox.code === 'consent-required', 'own voice without the ticked statement is refused', noBox);
  const viewer = await m.voices.createVoice(String(w.viewer), { ...base, trackId: String(w.ownTrack), whose: 'mine', consent: { agree: true, signedName: 'V' } });
  check(!viewer.ok && viewer.status === 403, 'a viewer cannot make a voice', viewer);
  const mine = await m.voices.createVoice(owner, { ...base, trackId: String(w.ownTrack), whose: 'mine', consent: { agree: true, signedName: 'Owner Name' } });
  check(mine.ok && mine.value.voice.status === 'consented' && mine.value.voice.consent?.method === 'checkbox', 'own voice with the checkbox is consented', mine);
  const stranger = await m.voices.createVoice(owner, { ...base, trackId: String(w.noAccountTrack), whose: 'someone', subjectName: 'No Account' });
  check(!stranger.ok && stranger.code === 'cannot-ask', 'a voice whose owner has no Cue account cannot be asked, so it is blocked', stranger);
  const other = await m.voices.createVoice(owner, { ...base, trackId: String(w.guestTrack), whose: 'someone', subjectName: 'Guest Person' });
  check(other.ok && other.value.voice.status === 'awaiting-consent' && other.value.asked === 'Guest Person' && !JSON.stringify(other.value).includes('voice-consent/'), 'someone else\'s voice waits; the maker never gets the consent link', other);
  if (!other.ok) return;
  const vid = other.value.voice.id;
  const gate = await m.voices.requireConsent(owner, vid);
  check(!gate.ok && gate.code === 'consent-required', 'the gate refuses a voice without consent', gate);
  const line = await m.Notification.findOne({ userId: w.guest, kind: 'voice_consent' }).lean();
  const token = (line?.link ?? '').split('/').pop() ?? '';
  check(Boolean(line?.link?.startsWith('/voice-consent/')) && token.length === 32, 'the link goes to the voice\'s owner only (inbox + email)', line);
  check(!(await m.Notification.exists({ userId: w.owner, kind: 'voice_consent' })), 'the maker gets no copy of it');
  const audio = Buffer.alloc(4096, 1);
  const asMaker = await m.consent.giveConsent(token, owner, audio, 'audio/webm', 'Guest Person');
  check(!asMaker.ok && asMaker.code === 'not-the-voice-owner', 'the maker cannot give consent for someone else, even with the link', asMaker);
  check(!(await m.consent.consentAsk(token, owner)).ok, 'the maker cannot even open the ask');
  check(!(await m.consent.giveConsent(token, String(w.editor), audio, 'audio/webm', 'Guest Person')).ok, 'nor can a teammate');
  check((await m.consent.consentAsk('x'.repeat(32), String(w.guest))).ok === false, 'a wrong link opens nothing');
  const ask = await m.consent.consentAsk(token, String(w.guest));
  check(ask.ok && ask.value.phrase.includes('Guest Person') && ask.value.phrase.includes('Owner'), 'the owner, signed in, sees the phrase naming both people', ask);
  check(!(await m.consent.giveConsent(token, String(w.guest), Buffer.alloc(10), 'audio/webm', 'Guest Person')).ok, 'an empty recording is refused');
  check(!(await m.consent.giveConsent(token, String(w.guest), audio, 'text/html', 'Guest Person')).ok, 'a non-audio upload is refused');
  const sentBefore = r2.sent;
  const given = await m.consent.giveConsent(token, String(w.guest), audio, 'audio/webm;codecs=opus', 'Guest Person');
  check(given.ok && r2.sent > sentBefore, 'the voice\'s owner, signed in, gives spoken consent and it is stored', given);
  check(!(await m.consent.giveConsent(token, String(w.guest), audio, 'audio/webm', 'Guest Person')).ok, 'the link works once');
  const after = await m.voices.requireConsent(owner, vid);
  check(after.ok && after.value.consent?.method === 'spoken' && Boolean(after.value.consent.audioKey) && String(after.value.consent.userId) === String(w.guest), 'with spoken consent on file the gate passes, signed by the owner\'s account', after.ok);
  await m.Notification.deleteMany({ userId: w.guest });
  await m.VoiceClone.deleteMany({ workspaceId: w.ws });
}

async function seedAi(seed: Seeder, m: M, w: W): Promise<Record<string, Id>> {
  const post = (extra: Record<string, unknown>) => seed.put(m.SocialPost, {
    workspaceId: w.ws, userId: w.owner, projectId: w.show, recordingId: w.take, accountName: 'acc', source: { kind: 'clip', id: w.clip, name: 'Best bit' },
    progress: 0, notes: [], attempts: 0, jobSeq: 0, quotaUnits: 0, queued: false, scheduledAt: null, ...extra,
  });
  const draft = (accountId: Id, status: string, extra: Record<string, unknown> = {}) => seed.put(m.PublisherDraft, {
    workspaceId: w.ws, userId: w.owner, accountId, platform: accountId === w.yt ? 'youtube' : 'instagram', accountName: 'acc', clipId: id(), recordingId: w.take, projectId: w.show,
    clipTitle: 'Best bit', score: 88, fields: { title: 'A great moment' }, copyBy: 'ai', why: { clip: 'x', time: 'y' }, status, auto: false, edited: false, ...extra,
  });
  const scheduledPost = await post({ platform: 'youtube', accountId: w.yt, status: 'scheduled', scheduledAt: new Date(Date.now() + 86_400_000), publisher: { draftId: id(), auto: false } });
  const ytPost = await post({ platform: 'youtube', accountId: w.yt, status: 'published', platformPostId: 'stubvideo1', url: 'https://youtu.be/stubvideo1', publisher: { draftId: id(), auto: true } });
  const igPost = await post({ platform: 'instagram', accountId: w.ig, status: 'published', platformPostId: '1789', publisher: { draftId: id(), auto: false } });
  const manualPost = await post({ platform: 'youtube', accountId: w.yt, status: 'scheduled', scheduledAt: new Date(Date.now() + 86_400_000) });
  const pending = await draft(w.yt, 'pending');
  await draft(w.yt, 'queued', { postId: scheduledPost, decidedBy: w.editor, decidedAt: new Date() });
  await draft(w.yt, 'queued', { postId: ytPost, auto: true });
  await draft(w.ig, 'queued', { postId: igPost, decidedBy: w.owner });
  const reply = await seed.put(m.Engage.EngageComment, {
    workspaceId: w.ws, accountId: w.yt, platform: 'youtube', externalId: 'c1', threadId: 'c1', remoteVideoId: 'v1', author: { handle: 'fan', platformId: 'p' },
    text: 'How do you edit?', writtenAt: new Date(), category: 'question', reason: 'asks', status: 'new', draft: { text: 'Thanks! I use Cue.', by: 'ai', at: new Date() }, purgeAt: new Date(Date.now() + 86_400_000),
  });
  return { scheduledPost, ytPost, igPost, manualPost, pending, reply };
}

async function activityStep(seed: Seeder, m: M, w: W): Promise<void> {
  const ids = await seedAi(seed, m, w);
  const page = await m.list.listAiActivity(String(w.owner), {});
  const by = (pre: string) => page.entries.filter((e) => e.id.startsWith(pre));
  check(by('clips:').length === 1 && by('draft:').length === 4 && by('reply:').length === 1, 'clips proposed, posts drafted and replies drafted are listed', page.entries.map((e) => e.id));
  const actions = new Set(page.entries.map((e) => e.undo?.action).filter(Boolean));
  check(['reject', 'unschedule', 'delete', 'dismiss'].every((a) => actions.has(a as never)), 'each kind of undo is offered', [...actions]);
  check(page.entries.some((e) => e.approvedBy === 'Editor') && page.entries.some((e) => e.approvedBy?.startsWith('Autopilot')), 'who approved: a person or autopilot');
  check(page.entries.some((e) => e.undoNote?.includes('Instagram')), 'Instagram posts say to delete them there');
  const asViewer = await m.list.listAiActivity(String(w.viewer), {});
  check(!asViewer.canUndo && asViewer.entries.every((e) => !e.undo) && !asViewer.entries.some((e) => e.kind === 'replies'), 'a viewer sees the log without undo or comment replies');
  const http = m.stub.fakePlatformHttp();
  const u = (user: Id, action: string, target: Id) => m.undo.undoAiAction(String(user), { action, target: String(target) }, http);
  check((await u(w.viewer, 'unschedule', ids.scheduledPost)).ok === false, 'a viewer cannot undo');
  check((await u(w.owner, 'unschedule', ids.manualPost)).ok === false, 'a post a person made in the composer is not reachable here');
  check((await u(w.editor, 'unschedule', ids.scheduledPost)).ok, 'undo unschedules a waiting post');
  check((await m.SocialPost.findById(ids.scheduledPost).lean())?.status === 'cancelled', 'it is cancelled');
  check((await u(w.owner, 'reject', ids.pending)).ok && (await m.PublisherDraft.findById(ids.pending).lean())?.status === 'rejected', 'undo rejects a waiting draft');
  const del = await u(w.owner, 'delete', ids.ytPost);
  check(del.ok && Boolean((await m.SocialPost.findById(ids.ytPost).lean())?.removedAt), 'undo deletes a published YouTube post through its adapter', del);
  const ig = await u(w.owner, 'delete', ids.igPost);
  check(!ig.ok && ig.status === 409, 'Instagram has no delete: refused with where to do it', ig);
  check((await u(w.owner, 'dismiss', ids.reply)).ok && !(await m.Engage.EngageComment.findById(ids.reply).lean())?.draft, 'undo dismisses a reply draft');
}

async function trashStep(seed: Seeder, m: M, w: W): Promise<void> {
  const post = await seed.put(m.SocialPost, {
    workspaceId: w.ws, userId: w.owner, projectId: w.show, recordingId: w.take, accountId: w.yt, platform: 'youtube', accountName: 'acc', status: 'scheduled',
    scheduledAt: new Date(Date.now() + 86_400_000), source: { kind: 'clip', id: w.clip, name: 'Best bit' }, progress: 0, notes: [], attempts: 0, jobSeq: 0, quotaUnits: 0,
  });
  await m.moves.trashTake(w.take, String(w.owner));
  const held = await m.SocialPost.findById(post).lean();
  check(held?.hold === 'trash' && held.status === 'waiting', 'trashing the take holds its scheduled post', held);
  const late = await seed.put(m.SocialPost, {
    workspaceId: w.ws, userId: w.owner, projectId: w.show, accountId: w.yt, platform: 'youtube', accountName: 'acc', status: 'waiting', scheduledAt: null,
    source: { kind: 'clip', id: w.clip, name: 'Best bit' }, progress: 0, notes: [], attempts: 0, jobSeq: 0, quotaUnits: 0,
  });
  await m.runPost.runPost(String(late), m.stub.fakePlatformHttp());
  check((await m.SocialPost.findById(late).lean())?.hold === 'trash', 'a post reaching its time while the take is in the Trash is held, not sent');
  check((await m.moves.restoreTake(w.take)).ok, 'restore');
  const back = await m.SocialPost.findById(post).lean();
  check(!back?.hold && back?.status === 'scheduled', 'restoring releases it to its own time', back);
  await m.moves.trashTake(w.take, String(w.owner));
  await m.purge.purgeTake(w.take);
  check((await m.SocialPost.findById(post).lean())?.status === 'cancelled', 'delete forever cancels it');
}

async function recapStep(seed: Seeder, m: M, w: W): Promise<void> {
  const session = await seed.put(m.Session, { userId: w.owner, name: 'Episode 9', status: 'ended', shareToken: `r1-${process.pid}` });
  await m.recap.noticeHostOfRecap(String(session), String(w.editor));
  await m.recap.noticeHostOfRecap(String(session), String(w.editor));
  const rows = await m.Notification.find({ userId: w.owner, kind: 'show_recap' }).lean();
  check(rows.length === 1 && rows[0].link === `/dashboard/recap/${String(session)}` && rows[0].title.includes('Editor ended Episode 9'), 'the host gets one recap line with the link', rows);
  const own = await seed.put(m.Session, { userId: w.owner, name: 'Own end', status: 'ended', shareToken: `r2-${process.pid}` });
  await m.recap.noticeHostOfRecap(String(own), String(w.owner));
  check(!(await m.Notification.exists({ userId: w.owner, link: `/dashboard/recap/${String(own)}` })), 'no line when the host ended it');
  await m.Notification.deleteMany({ userId: w.owner });
}

async function main(): Promise<void> {
  await openCheckDb('ai-trust-db');
  const r2 = stubR2();
  const seed = new Seeder();
  const m = await load();
  await Promise.all([m.SocialPost.init(), m.PublisherDraft.init(), m.VoiceClone.init(), m.Notification.init()]);
  try {
    const w = await world(seed, m);
    await engagerStep(m, w);
    await voiceStep(m, w, r2);
    await activityStep(seed, m, w);
    await trashStep(seed, m, w);
    await recapStep(seed, m, w);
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
