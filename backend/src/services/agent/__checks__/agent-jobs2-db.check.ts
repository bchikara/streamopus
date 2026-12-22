/**
 * Ask Cue's phase 2 jobs against a real Mongo and Redis, over HTTP on
 * 127.0.0.1 exactly as in the app (the fake YouTube answers, SOCIAL_STUB):
 *  - comment triage: a group of replies is ONE approval; the agent's own
 *    sign-in cannot send it (confirm-only route); the person's click with
 *    their edits sends exactly the edited group once (a left-out reply is
 *    never sent, a second click sends nothing more); spam in a group sent
 *    by a person directly is never answered;
 *  - episode clean up: proposals applied by id cut the edit server side
 *    (rev + 1, a "Before Ask Cue clean up" version kept for undo), applying
 *    again changes nothing, another person's run and a viewer get 404;
 *  - export_start makes one export row, the same step retried makes no second.
 *
 *   run:   npx tsx src/services/agent/__checks__/agent-jobs2-db.check.ts
 *   needs: CHECK_MONGO_URI (a throwaway database, dropped at the end) and
 *          redis-server installed (a throwaway one on a free port).
 */
import mongoose from 'mongoose';
import { check, finish, throwawayRedis } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { asPerson, checkEnv, reservePort, seed, startApp, type Seed } from './agentHarness';

checkEnv('cue-agent-jobs2');
process.env.SOCIAL_STUB = 'true';
process.env.PROCESS_ROLE = 'api';

let port = 0;

async function toolsFor(userId: string, runId: string) {
  const { loopbackApi } = await import('../internalApi');
  const { CATALOG, loopTools } = await import('../tools/catalog');
  const { mongoConfirmer } = await import('../confirm');
  const api = loopbackApi({ userId, runId, baseUrl: `http://127.0.0.1:${port}` });
  const drafts = { save: async () => { throw new Error('none'); }, get: async () => null };
  const tools = loopTools([...CATALOG], { api, drafts, userId, runId }, mongoConfirmer(runId));
  const by = new Map(tools.map((t) => [t.definition.name, t]));
  return (name: string, input: Record<string, unknown>, id = 'toolu_1') => by.get(name)!.run(input, { signal: new AbortController().signal, toolUseId: id });
}

const trustedOf = (content: string): Record<string, unknown> => JSON.parse(content.split('<untrusted_data>')[0].trim()) as Record<string, unknown>;

async function triage(s: Seed): Promise<void> {
  const { seedComments } = await import('../__eval__/tasks2');
  const { EngageComment } = await import('../../../models/EngageComment');
  const { AgentConfirmation } = await import('../../../models/AgentConfirmation');
  const { confirmationView, redeemConfirmation } = await import('../confirm');
  const { loopbackApi } = await import('../internalApi');
  const { stubCommentReplies } = await import('../../social/stub/fakeYoutubeComments');
  await seedComments(s);
  const runId = new mongoose.Types.ObjectId().toString();
  const call = await toolsFor(s.owner, runId);
  const listed = await call('comments_list', { filter: 'todo', limit: 10 });
  const rows = (trustedOf(listed.content).comments ?? []) as Array<{ comment_id: string; category: string }>;
  check(listed.ok && rows.length === 2 && !rows.some((r) => r.category === 'spam'), 'comments_list: question and praise, spam held back', rows);
  const ids = rows.map((r) => r.comment_id);
  const prepared = await call('comments_send_replies', { replies: ids.map((id) => ({ comment_id: id, text: 'Thanks for watching, I use an SM7B.' })) });
  check(prepared.ok && prepared.content.includes('waiting_for_approval'), 'a group is prepared, not sent');
  const row = await AgentConfirmation.findOne({ runId });
  check(Boolean(row) && (row!.call.body.replies as unknown[]).length === 2, 'one approval holds the whole group');
  const direct = await loopbackApi({ userId: s.owner, runId, baseUrl: `http://127.0.0.1:${port}` }).call('POST', '/api/engage/replies/send', { body: row!.call.body });
  check(direct.status === 403, 'the agent sign-in cannot send the group itself', direct.status);
  const token = confirmationView(row!).token;
  const edits = { replies: { [ids[0]]: 'Thank you! It is a Shure SM7B.', [ids[1]]: '' } };
  const done = await redeemConfirmation(s.owner, String(row!._id), token, (u, r, c) => loopbackApi({ userId: u, runId: r, confirmationId: c, baseUrl: `http://127.0.0.1:${port}` }), edits);
  const sent = stubCommentReplies();
  check(done.status === 'done' && sent.length === 1 && sent[0].text === 'Thank you! It is a Shure SM7B.', 'the click sends the edited group: one reply, the person\'s words', { status: done.status, result: done.result, sent });
  check((await EngageComment.findById(ids[1]))?.status === 'new', 'the reply left out is not sent');
  const again = await redeemConfirmation(s.owner, String(row!._id), token).catch((e: Error) => e);
  check(again instanceof Error && stubCommentReplies().length === 1, 'a second click sends nothing more');
  const spam = await EngageComment.findOne({ workspaceId: s.ws, category: 'spam' });
  const person = await asPerson(port, s.owner, 'POST', '/api/engage/replies/send', { replies: [{ commentId: String(spam!._id), text: 'Hi' }] });
  check(person.status === 409 && stubCommentReplies().length === 1, 'spam in a group is never answered', person);
}

async function cleanup(s: Seed): Promise<void> {
  const { seedFillers } = await import('../__eval__/tasks2');
  const { Edit, Export } = await import('../../../models/Project');
  const { EditVersion } = await import('../../../models/EditVersion');
  await seedFillers(s);
  const runId = new mongoose.Types.ObjectId().toString();
  const call = await toolsFor(s.owner, runId);
  const p = await call('edit_cleanup_propose', { recording_id: String(s.rec), edit_id: '', ask: 'fillers' });
  const d = trustedOf(p.content);
  const props = (d.proposals ?? []) as Array<{ proposal_id: string; seconds_removed: number }>;
  check(p.ok && d.edit_made === true && props.length === 1 && props[0].seconds_removed > 0, 'propose: an edit is made and the fillers proposed', d);
  const editId = String(d.edit_id);
  const before = await Edit.findById(editId).lean<{ rev: number; timeline: { clips: unknown[] } }>();
  const viewerTry = await asPerson(port, s.viewer, 'POST', `/api/edits/${editId}/assist/${String(d.run_id)}/apply`, { ids: [props[0].proposal_id] });
  check(viewerTry.status === 404, 'a viewer cannot apply', viewerTry.status);
  const editorTry = await asPerson(port, s.editor, 'POST', `/api/edits/${editId}/assist/${String(d.run_id)}/apply`, { ids: [props[0].proposal_id] });
  check(editorTry.status === 404, 'another person cannot apply this run', editorTry.status);
  const a = await call('edit_apply_proposals', { edit_id: editId, run_id: String(d.run_id), proposal_ids: [props[0].proposal_id] }, 'toolu_2');
  const after = await Edit.findById(editId).lean<{ rev: number; timeline: { clips: unknown[] } }>();
  check(a.ok && after!.rev === before!.rev + 1 && after!.timeline.clips.length > before!.timeline.clips.length, 'apply cuts the edit server side (rev + 1)', { a: a.content, before: before?.rev, after: after?.rev });
  check(await EditVersion.countDocuments({ editId, name: 'Before Ask Cue clean up' }) === 1, 'the edit as it was is kept as a version (undo)');
  const twice = await asPerson(port, s.owner, 'POST', `/api/edits/${editId}/assist/${String(d.run_id)}/apply`, { ids: [props[0].proposal_id] });
  check(twice.status === 200 && (await Edit.findById(editId).lean<{ rev: number }>())!.rev === after!.rev, 'applying again changes nothing', twice.body);
  const e1 = await call('export_start', { edit_id: editId, format: 'mp3' }, 'toolu_3');
  const e2 = await call('export_start', { edit_id: editId, format: 'mp3' }, 'toolu_3');
  check(e1.ok && e2.ok && (await Export.countDocuments({ editId })) === 1, 'export_start: one export, a retried step makes no second', [e1.content, e2.content]);
}

async function main(): Promise<void> {
  port = await reservePort();
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb('agent-jobs2');
  process.env.USAGE_ENFORCE = 'true';
  const app = await startApp(port);
  try {
    const User = (await import('../../../models/User')).default;
    const s = await seed('j2');
    await User.updateOne({ _id: s.owner }, { $set: { plan: 'creator' } });
    await triage(s);
    await cleanup(s);
  } catch (e) {
    check(false, 'crashed', (e as Error).stack);
  } finally {
    app.server.close();
    await closeCheckDb();
    redis.kill();
  }
  finish();
}

void main();
