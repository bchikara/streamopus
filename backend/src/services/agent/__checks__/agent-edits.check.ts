// Standalone check of the person's edits on an approval (approvalEdits.ts) and the e2e scripted model (e2eModel.ts). Pure: no database, no network.
//
//   run (from backend/):  npx tsx src/services/agent/__checks__/agent-edits.check.ts
//
// Edits change only the words a draft already has and, on YouTube, the
// privacy; never the account, clip, time or another tool's call. The scripted
// model reads, then ends, and honours [fail] and Stop.

import assert from 'node:assert/strict';
import { applyApprovalEdits, type EditableCall } from '../approvalEdits';
import { e2eModel } from '../e2eModel';
import type { ModelRequest } from '../types';

let n = 0;
const ok = (name: string, fn: () => void | Promise<void>): Promise<void> => Promise.resolve().then(fn).then(() => { n++; process.stdout.write(`ok   ${name}\n`); });

const yt = (): EditableCall => ({
  tool: 'posts_schedule',
  preview: { platform: 'youtube', account_id: 'a1', clip_id: 'c1', when: 'queue', scheduled_at: null, fields: { title: 'Old', description: 'Words', privacy: 'private', tags: ['x'] } },
  call: { body: { source: { kind: 'clip', id: 'c1' }, when: 'queue', targets: [{ accountId: 'a1', youtube: { title: 'Old', description: 'Words', privacy: 'private', tags: ['x'] } }] } },
});

async function main(): Promise<void> {
  await ok('no edits keeps the prepared call', () => {
    const c = yt();
    const r = applyApprovalEdits(c, undefined);
    assert.ok(r.ok && !r.changed && r.body === c.call.body);
    const e = applyApprovalEdits(c, {});
    assert.ok(e.ok && !e.changed);
  });
  await ok('words and YouTube privacy change; account, clip and time stay', () => {
    const r = applyApprovalEdits(yt(), { title: 'New <b>title</b>', privacy: 'unlisted' });
    assert.ok(r.ok && r.changed);
    if (!r.ok) return;
    const t = (r.body.targets as Array<Record<string, Record<string, unknown>>>)[0];
    assert.equal(t.youtube.title, 'New btitle/b');
    assert.equal(t.youtube.privacy, 'unlisted');
    assert.deepEqual(t.youtube.tags, ['x']);
    assert.equal(t.accountId, 'a1');
    assert.deepEqual(r.body.source, { kind: 'clip', id: 'c1' });
    assert.equal(r.body.when, 'queue');
    assert.equal((r.preview.fields as Record<string, unknown>).privacy, 'unlisted');
    assert.equal(r.preview.edited, true);
  });
  await ok('refused: a field the draft does not have, the account, tags, a bad privacy', () => {
    for (const bad of [{ caption: 'x' }, { accountId: 'a2' }, { tags: ['y'] }, { privacy: 'everyone' }, { title: 5 }, { title: 'x'.repeat(5001) }, 'title', ['title']]) {
      assert.equal(applyApprovalEdits(yt(), bad).ok, false, JSON.stringify(bad));
    }
  });
  await ok('refused: privacy on a platform other than YouTube', () => {
    const c: EditableCall = { tool: 'posts_schedule', preview: { platform: 'tiktok', fields: { caption: 'a', privacy: '' } }, call: { body: { targets: [{ accountId: 'a', tiktok: { caption: 'a', privacy: '' } }] } } };
    assert.equal(applyApprovalEdits(c, { privacy: 'public' }).ok, false);
    const r = applyApprovalEdits(c, { caption: 'b' });
    assert.ok(r.ok && r.changed);
  });
  await ok('refused: edits on another tool', () => {
    assert.equal(applyApprovalEdits({ ...yt(), tool: 'publisher_approve_draft' }, { title: 'x' }).ok, false);
    assert.equal(applyApprovalEdits({ ...yt(), tool: 'publisher_approve_draft' }, undefined).ok, true);
  });

  const req = (task: string, assistantTurns = 0): ModelRequest => ({
    model: 'm', system: 's', maxTokens: 100,
    tools: ['recordings_list', 'accounts_list'].map((name) => ({ name, description: '', input_schema: { type: 'object' }, strict: true as const })),
    messages: [{ role: 'user', content: task }, ...Array.from({ length: assistantTurns }, () => ({ role: 'assistant' as const, content: [] }))],
  });
  await ok('scripted model: reads first, then ends with plain words', async () => {
    const m = e2eModel();
    const a = await m(req('Turn it into posts'), new AbortController().signal);
    assert.equal(a.stopReason, 'tool_use');
    assert.deepEqual(a.content.filter((b) => b.type === 'tool_use').map((b) => (b as { name: string }).name), ['recordings_list', 'accounts_list']);
    const b = await m(req('Turn it into posts', 1), new AbortController().signal);
    assert.equal(b.stopReason, 'end_turn');
  });
  await ok('scripted model: [fail] throws, [slow] stops on abort', async () => {
    const m = e2eModel();
    await assert.rejects(m(req('x [fail]'), new AbortController().signal));
    const ctl = new AbortController();
    const p = m(req('x [slow]'), ctl.signal);
    ctl.abort(new Error('stop'));
    await assert.rejects(p);
  });
  process.stdout.write(`\n${n} passed\n`);
}

main().catch((e: Error) => { process.stdout.write(`FAIL ${e.message}\n`); process.exit(1); });
