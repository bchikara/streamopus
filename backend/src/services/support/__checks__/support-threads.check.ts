/**
 * Support threads against a real local Mongo (services/support/supportThreads.ts):
 * create with the first message, append only to your own thread, someone
 * else's reads as missing, the message cap, a closed thread reopening, and a
 * team reply. Sends nothing (delivery lives in supportDelivery.ts).
 *
 *   run:   npx tsx src/services/support/__checks__/support-threads.check.ts
 *   needs: a local mongod on :27017 (a database of its own, utils/__checks__/checkDb). Uses throwaway user
 *          ids and removes their threads at the end.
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

async function main(): Promise<void> {
  await openCheckDb('support-threads');
  const { SupportThread } = await import('../../../models/SupportThread');
  await SupportThread.init();
  const s = await import('../supportThreads');
  const { SUPPORT_MAX_MESSAGES } = await import('../supportRules');

  const me = String(new mongoose.Types.ObjectId());
  const other = String(new mongoose.Types.ObjectId());
  const sessionId = String(new mongoose.Types.ObjectId());
  try {
    const t = await s.createThread(me, { body: 'Camera is black', context: { page: 'green-room', role: 'guest', sessionId }, replyEmail: 'me@mail.com' });
    const id = String(t._id);
    check(t.messages.length === 1 && t.messages[0].from === 'person' && t.status === 'open', 'created with the first message, open');
    check(t.role === 'guest' && String(t.sessionId) === sessionId && t.replyEmail === 'me@mail.com', 'role, session and reply address stored');
    const bare = await s.createThread(me, { body: 'No diagnostics' });
    check(bare.role === 'other' && bare.context === undefined && bare.sessionId === undefined, 'diagnostics off: no context, role other');

    check((await s.getOwnThread(me, id))?.id === id, 'owner reads it');
    check(await s.getOwnThread(other, id) === null, 'someone else cannot read it');
    check(await s.getOwnThread(me, 'nonsense') === null && await s.getOwnThread(me, String(new mongoose.Types.ObjectId())) === null, 'junk and unknown ids read as missing');

    const added = await s.appendPersonMessage(me, id, 'Still black');
    check('thread' in added && added.thread.messages.length === 2, 'owner appends');
    const theirs = await s.appendPersonMessage(other, id, 'sneaky');
    check('refused' in theirs && theirs.refused === 'not-found', 'someone else cannot append');
    check((await SupportThread.findById(id))?.messages.length === 2, 'their attempt changed nothing');

    const reply = await s.addTeamReply(id, 'Try another browser', true);
    check(reply?.status === 'closed' && reply?.messages[2].from === 'team', 'team reply stored, closed');
    const reopened = await s.appendPersonMessage(me, id, 'That worked, one more thing');
    check('thread' in reopened && reopened.thread.status === 'open', 'writing to a closed thread reopens it');
    check(await s.addTeamReply('nonsense', 'x', false) === null, 'team reply to a junk id');

    const full = await s.createThread(me, { body: 'start' });
    await SupportThread.updateOne({ _id: full._id }, { $push: { messages: { $each: Array.from({ length: SUPPORT_MAX_MESSAGES - 1 }, () => ({ from: 'person', body: 'x' })) } } });
    const over = await s.appendPersonMessage(me, String(full._id), 'one more');
    check('refused' in over && over.refused === 'too-many', 'a full thread refuses more');

    const list = await s.listOwnThreads(me);
    check(list.length === 3 && list.every((x) => String(x.userId) === me), 'list: only my threads', list.length);
    check((await s.listOwnThreads(other)).length === 0, 'list: someone else sees none');
    const view = s.threadView(t);
    check(view.id === id && view.messages[0].body === 'Camera is black' && typeof view.createdAt === 'string', 'view shape');

    await s.markTeamNotified(id, new Date('2026-11-25T00:00:00Z'));
    check((await SupportThread.findById(id))?.teamNotifiedAt?.toISOString() === '2026-11-25T00:00:00.000Z', 'team notified time stored');
  } finally {
    await SupportThread.deleteMany({ userId: { $in: [me, other] } });
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((error: unknown) => {
  process.stdout.write(`FAIL crashed ${(error as Error).message}\n`);
  process.exit(1);
});
