/**
 * Meeting memory against a real local Mongo (services/meetingMemory.ts,
 * services/meetingMemoryItems.ts): built for the host when a meeting has
 * ended, never for the others until they choose it; AI facts with a fake
 * client; edits kept and ticks followed on a rebuild; a tick in memory ticks
 * the meeting; forgetting one thing survives a rebuild; a hand-written note;
 * the private brief; per-meeting off; account switch off; losing access;
 * forget everything; the account export section; deleting the session.
 *
 *   run:   npx tsx src/services/__checks__/meeting-memory-db.check.ts
 *   needs: a local mongod on :27017 (a database of its own, utils/__checks__/checkDb) and Redis (the
 *          reminder queue is loaded). Uses throwaway users on example.test
 *          and removes everything it made. Also: someone who may not read
 *          the meeting cannot opt in, and a reader taken off the share list
 *          stops getting rows on the next rebuild (security review).
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import type { LlmClient } from '../llm';
import type { JsonCall, JsonResult } from '../llm/types';
import type { ISession } from '../../models/Session';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

const fakeLlm: LlmClient = {
  available: true,
  async generateJson<T>(_call: JsonCall<T>): Promise<JsonResult<T>> {
    return { value: { facts: [{ text: 'Sam leads the pricing page', about: ['Sam Lee'], line: 1 }] } as T, model: 'fake', inputTokens: 1, outputTokens: 1 };
  },
};

async function main(): Promise<void> {
  await openCheckDb('meeting-memory');
  const User = (await import('../../models/User')).default;
  const Meeting = (await import('../../models/Meeting')).default;
  const MeetingMemory = (await import('../../models/MeetingMemory')).default;
  const mem = await import('../meetingMemory');
  const items = await import('../meetingMemoryItems');
  const { SECTIONS } = await import('../accountExportSections');
  const { purgeSessionData } = await import('../sessionPurge');
  const q = await import('../../queues/meetingReminderQueue');

  const tag = Date.now().toString(36);
  const [host, sam, ana, zed] = await User.create([
    { name: 'Riya Host', email: `riya-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Sam Lee', email: `sam-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Ana Ruiz', email: `ana-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Zed Out', email: `zed-${tag}@example.test`, provider: 'local', emailVerified: true },
  ]);
  const [H, S, A, Z] = [host, sam, ana, zed].map((u) => String(u._id));
  const sessionId = new mongoose.Types.ObjectId();
  const m = await Meeting.create({
    sessionId, userId: host._id, name: 'Weekly sync #4', status: 'ended', startedAt: new Date(Date.now() - 3600_000), endedAt: new Date(),
    people: [{ userId: H, name: 'Riya Host' }, { userId: S, name: 'Sam Lee' }], sharedWith: [A],
    lines: [
      { id: 'l0', userId: H, name: 'Riya Host', startMs: 0, endMs: 3000, text: 'We agreed to launch in January.' },
      { id: 'l1', userId: S, name: 'Sam Lee', startMs: 4000, endMs: 9000, text: "I will send the deck by Friday. I'm out next week for the conference." },
    ],
  });
  const mine = (u: string) => MeetingMemory.find({ userId: u, meetingId: m._id }).lean();
  try {
    check(await mem.syncMeetingMemory(String(m._id), { ai: true, llm: fakeLlm }) === 1, 'built for one person (the host)');
    const rows = await mine(H);
    const keys = rows.map((r) => r.key ?? '').sort();
    check(keys.includes('s') && keys.some((k) => k.startsWith('d:')) && keys.some((k) => k.startsWith('a:')) && keys.some((k) => k.startsWith('r:')) && keys.some((k) => k.startsWith('x:')), 'gist, decision, action, rules fact, AI fact', keys);
    check((await mine(S)).length === 0 && (await mine(A)).length === 0, 'nothing for Sam or Ana until they choose');
    const action = rows.find((r) => r.key?.startsWith('a:'));
    check(action?.ownerUserId === S && Boolean(action?.due) && action?.series?.endsWith('|weekly sync') === true, 'action with owner, date and series', action);

    await mem.setRemember(m, S, true);
    const samRows = await mine(S);
    check(samRows.length > 0 && !samRows.some((r) => r.kind === 'person' && r.about[0]?.userId === S), 'Sam chose it: kept for him, without his own facts', samRows.map((r) => r.key));
    check((await Meeting.findById(m._id).lean())?.memoryOn.includes(S) === true, 'Sam listed as remembering');

    const fresh = await Meeting.findById(m._id);
    check(fresh !== null && await mem.setRemember(fresh, Z, true) === false, 'someone who may not read the meeting cannot opt in');
    check((await mine(Z)).length === 0 && !(await Meeting.findById(m._id).lean())?.memoryOn.includes(Z), 'and gets nothing, is not listed');
    await Meeting.updateOne({ _id: m._id }, { $addToSet: { memoryOn: Z } });
    await mem.syncMeetingMemory(String(m._id));
    check((await mine(Z)).length === 0 && !(await Meeting.findById(m._id).lean())?.memoryOn.includes(Z), 'listed by hand without access: a rebuild gives nothing and takes them off');

    check(await mem.setRemember((await Meeting.findById(m._id))!, A, true) === true && (await mine(A)).length > 0, 'shared reader Ana opts in and gets rows');
    await Meeting.updateOne({ _id: m._id }, { $pull: { sharedWith: A } });
    await mem.syncMeetingMemory(String(m._id));
    check((await mine(A)).length === 0 && !(await Meeting.findById(m._id).lean())?.memoryOn.includes(A), 'Ana off the share list: the next rebuild drops her rows and her opt-in');

    const edited = await items.editItem(H, String(action?._id), { text: 'Sam: deck to the board' });
    check(edited?.source === 'edited' && edited.text === 'Sam: deck to the board', 'edit kept as edited', edited);
    const ticked = await items.editItem(H, String(action?._id), { done: true });
    const notes = (await Meeting.findById(m._id).lean())?.notes;
    check(ticked?.done === true && notes?.actions.find((a) => `a:${a.id}` === action?.key)?.done === true, 'tick in memory ticks the meeting', notes?.actions);
    const samAction = (await mine(S)).find((r) => r.key === action?.key);
    check(samAction?.done === true, "Sam's memory follows the tick");
    await mem.syncMeetingMemory(String(m._id));
    const after = await MeetingMemory.findById(action?._id).lean();
    check(after?.text === 'Sam: deck to the board' && after.done === true, 'a rebuild keeps the edited words and the tick', after);
    check((await mine(H)).some((r) => r.key?.startsWith('x:')), 'a rules rebuild keeps the AI fact');

    const decision = (await mine(H)).find((r) => r.kind === 'decision');
    check(await items.forgetItem(H, String(decision?._id)), 'forget one thing');
    await mem.syncMeetingMemory(String(m._id));
    // Forgetting moves it to the Trash (agent-soft-delete): hidden, and a rebuild neither re-adds nor rewrites it.
    const trashed = await MeetingMemory.collection.findOne({ _id: decision?._id });
    check(!(await MeetingMemory.findById(decision?._id)) && trashed?.deletedAt instanceof Date && !(await items.listMemory(H)).some((v) => v.id === String(decision?._id)), 'forgotten goes to the Trash, hidden through a rebuild', trashed);
    check(!(await mine(H)).some((r) => r.key === decision?.key), 'a rebuild does not add the decision again while it is in the Trash');
    await (await import('../trash/softPurge')).purgeMemory(decision?._id);
    await mem.syncMeetingMemory(String(m._id));
    const gone = await MeetingMemory.findById(decision?._id).lean();
    check(gone?.forgotten === true && gone.text === '' && !(await items.listMemory(H)).some((v) => v.id === String(decision?._id)), 'deleted forever: forgotten stays forgotten, no words, not listed', gone);

    const note = await items.addNote(H, 'Ask Sam about the budget before the board');
    check(note.kind === 'note' && note.about.map((p) => p.userId).join() === S, 'hand-written note names Sam', note);

    const session = { _id: sessionId, userId: host._id, name: 'Weekly sync #5', invitees: [{ email: sam.email, role: 'guest' }] } as unknown as ISession;
    const brief = await items.briefFor(H, session);
    const forSam = brief?.people.find((p) => p.userId === S);
    check(forSam?.last?.meetingId === String(m._id) && forSam.last.summary.length > 0, 'brief: last time with Sam (from the invite list)', brief);
    check(Boolean(brief?.series?.last.meetingId === String(m._id)), 'brief: same series', brief?.series);
    check(forSam?.facts.some((f) => f.id === note.id) === true, 'brief: the note about Sam', forSam?.facts);

    await items.setMemoryOn(S, false);
    check(await items.briefFor(S, session) === null, 'memory off: no brief');
    await MeetingMemory.deleteMany({ userId: S });
    await mem.syncMeetingMemory(String(m._id));
    check((await mine(S)).length === 0, 'memory off: nothing new kept');
    await items.setMemoryOn(S, true);
    await mem.syncMeetingMemory(String(m._id));
    check((await mine(S)).length > 0, 'memory back on: kept again');
    await mem.forgetMeetingFor(m._id, S);
    check((await mine(S)).length === 0 && !(await Meeting.findById(m._id).lean())?.memoryOn.includes(S), 'lost access: what Sam kept goes');

    await mem.setRemember(m, H, false);
    check((await mine(H)).length === 0 && (await Meeting.findById(m._id).lean())?.memoryOff.includes(H) === true, 'host: "don\'t remember this meeting" drops it');
    await mem.syncMeetingMemory(String(m._id));
    check((await mine(H)).length === 0, 'and a rebuild leaves it out');
    await mem.setRemember(m, H, true);
    check((await mine(H)).length > 0, 'remembered again');

    const section = SECTIONS.find((s) => s.name === 'meetingMemory');
    const exported: unknown[] = [];
    if (section) {
      const src = await section.rows({ uid: new mongoose.Types.ObjectId(H), projectIds: [], recordingIds: [], transcriptIds: [], sessionIds: [] });
      for await (const r of src as AsyncIterable<unknown>) exported.push(r);
    }
    check(exported.length === (await MeetingMemory.countDocuments({ userId: H, forgotten: false })) && exported.length > 0, 'account export has the memory', exported.length);

    check(await items.forgetAll(H) >= 2 && (await MeetingMemory.countDocuments({ userId: H })) === 0, 'forget everything');
    const offNow = (await Meeting.findById(m._id).lean())?.memoryOff;
    check(offNow?.includes(H) === true, 'and its meetings stay forgotten', offNow);
    await mem.syncMeetingMemory(String(m._id));
    check((await mine(H)).length === 0, 'a rebuild after forget everything keeps nothing');

    await MeetingMemory.create({ userId: host._id, meetingId: m._id, sessionId, kind: 'summary', text: 'x', key: 's', source: 'auto' });
    await items.addNote(H, 'Kept by hand');
    await purgeSessionData([sessionId]);
    check((await MeetingMemory.countDocuments({ sessionId })) === 0 && (await MeetingMemory.countDocuments({ userId: H, kind: 'note' })) === 1, 'deleting the session drops its memory, notes by hand stay');
  } finally {
    await Meeting.deleteOne({ _id: m._id });
    await MeetingMemory.deleteMany({ userId: { $in: [H, S, A, Z] } });
    await User.deleteMany({ _id: { $in: [H, S, A, Z] } });
    await q.meetingReminderQueue.close();
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: Error) => { process.stdout.write(`FAIL ${e.stack}\n`); process.exit(1); });
