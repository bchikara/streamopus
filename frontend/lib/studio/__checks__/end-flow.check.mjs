// Run: node --experimental-strip-types lib/studio/__checks__/end-flow.check.mjs
// "End for everyone" leaves at once (owner P0 2026-12-20): own take stopped first, the server told,
// the studio left and the recap opened in the same tick; nothing slow (upload, egress, server answer) is waited for.
import { endForEveryone, endPathFor } from '../endFlow.ts';
let fail = 0;
const t = (name, ok, got) => { if (!ok) { fail++; console.log('FAIL', name, JSON.stringify(got)); } else console.log('ok  ', name); };

function run(over = {}) {
  const order = [];
  const logs = [];
  let answer = null;
  endForEveryone({
    sessionId: 's1',
    emitEnd: (id, answered) => { order.push(`emit:${id}`); answer = answered; },
    stopOwnRecording: () => { order.push('stop'); return new Promise(() => undefined); },
    leave: () => order.push('leave'),
    navigate: (path) => order.push(`go:${path}`),
    log: (message, data) => logs.push({ message, data }),
    now: () => 1000,
    ...over,
  });
  return { order, logs, answer };
}

const a = run();
t('order: stop own take, tell the server, leave, open the recap', a.order.join(' ') === 'stop emit:s1 leave go:/dashboard/recap/s1', a.order);
t('a take that never finishes uploading does not hold the end', a.order.includes('go:/dashboard/recap/s1'), a.order);
t('the server answer is not waited for', a.order.at(-1) === 'go:/dashboard/recap/s1' && a.logs.some((l) => l.message === '[End] left the studio'), a.logs);
a.answer({ ok: true });
t('the server answer is logged with its time', a.logs.some((l) => l.message === '[End] server announced the end' && l.data.ok === true && l.data.ms === 0), a.logs);

const b = run({ stopOwnRecording: () => { throw new Error('no recorder'); } });
t('a recorder that throws still ends and leaves', b.order.join(' ') === 'emit:s1 leave go:/dashboard/recap/s1', b.order);

const c = run({ stopOwnRecording: () => Promise.reject(new Error('flush failed')) });
await new Promise((r) => setTimeout(r, 0));
t('a recorder stop that fails later is logged, not thrown', c.logs.some((l) => l.message.includes('did not stop cleanly')), c.logs);

const d = run({ sessionId: null });
t('no session: nothing sent, back to Today', !d.order.some((x) => x.startsWith('emit')) && d.order.at(-1) === 'go:/dashboard', d.order);
t('recap path', endPathFor('abc') === '/dashboard/recap/abc' && endPathFor(undefined) === '/dashboard', null);

if (fail) { console.log(`${fail} failed`); process.exit(1); }
