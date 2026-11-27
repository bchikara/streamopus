// Standalone check for the alert queue and read-aloud clips (services/alerts/alertQueue.ts, readAloud.ts).
//
//   run (from backend/):  npx tsx src/services/alerts/__checks__/alert-queue.check.ts
//
// Asserts with a fake clock and fake timers (no server, no LiveKit, no voice service): alerts play one at
// a time in arrival order with a gap; pause lets the current one finish and holds the rest; skip ends the
// current one at once and tells renderers; clear drops the waiting ones; a kind turned off is skipped;
// the line is capped; sessions are separate. Read-aloud: a stubbed voice is held under a random id for its
// own session only, and a slow or failing voice gives no clip.

import { ALERT_GAP_MS, ALERT_QUEUE_MAX, AlertQueue, type AlertPlay, type AlertsSnapshot, type Prepared } from '../alertQueue';
import { SPEECH_TIMEOUT_MS, speakAlert, speechClip } from '../readAloud';
import type { AlertEvent } from '../../../utils/alertEvent';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

let clock = 0;
const timers: Array<{ at: number; fn: () => void; id: number }> = [];
let tid = 0;
const played: string[] = [];
const stopped: string[] = [];
let last: AlertsSnapshot | null = null;
const off = new Set<string>();
const flush = () => new Promise<void>((r) => setImmediate(r));

async function advanceTo(ms: number): Promise<void> {
  for (;;) {
    await flush();
    timers.sort((a, b) => a.at - b.at);
    const next = timers[0];
    if (!next || next.at > ms) break;
    timers.shift();
    clock = next.at;
    next.fn();
  }
  clock = ms;
  await flush();
}

const q = new AlertQueue({
  now: () => clock,
  setTimer: (fn, ms) => { const id = ++tid; timers.push({ at: clock + ms, fn, id }); return id; },
  clearTimer: (h) => { const i = timers.findIndex((x) => x.id === h); if (i >= 0) timers.splice(i, 1); },
  prepare: async (_s, e): Promise<Prepared | null> => (off.has(e.kind) ? null : { ms: 1000, speech: null }),
  play: (s, p: AlertPlay) => played.push(`${s}:${p.event.name}`),
  stop: (_s, id) => stopped.push(id),
  changed: (_s, snap) => { last = snap; },
});
const ev = (name: string, kind: AlertEvent['kind'] = 'follow'): AlertEvent => ({ id: `id-${name}`, kind, name, source: 'test', at: clock });

async function run(): Promise<void> {
  q.enqueue('s1', ev('a'));
  q.enqueue('s1', ev('b'));
  q.enqueue('s1', ev('c'));
  await advanceTo(0);
  t('first plays at once', played.join() === 's1:a');
  t('others wait', q.snapshot('s1').waiting.length === 2 && q.snapshot('s1').playing?.event.name === 'a');
  await advanceTo(1000 + ALERT_GAP_MS - 1);
  t('no overlap before time and gap', played.length === 1);
  await advanceTo(1000 + ALERT_GAP_MS);
  t('second follows after the gap', played.join() === 's1:a,s1:b');

  q.setPaused('s1', true);
  await advanceTo(10_000);
  t('pause lets the current finish and holds the rest', played.length === 2 && q.snapshot('s1').playing === null && q.snapshot('s1').waiting.length === 1 && q.snapshot('s1').paused);
  q.setPaused('s1', false);
  await advanceTo(10_000);
  t('resume plays the next', played[played.length - 1] === 's1:c');
  q.skip('s1');
  await advanceTo(10_000);
  t('skip ends it now and tells renderers', stopped.join() === 'id-c' && q.snapshot('s1').playing === null);
  t('state reaches the studio', last !== null && (last as AlertsSnapshot).recent[0]?.name === 'c');

  q.setPaused('s1', true);
  for (let i = 0; i < ALERT_QUEUE_MAX; i++) q.enqueue('s1', ev(`n${i}`));
  t('line is capped', !q.enqueue('s1', ev('over')).ok);
  q.clear('s1');
  t('clear drops the waiting', q.snapshot('s1').waiting.length === 0);
  q.setPaused('s1', false);

  off.add('raid');
  q.enqueue('s2', ev('r', 'raid'));
  q.enqueue('s2', ev('f'));
  await advanceTo(10_000);
  t('a kind turned off is skipped', played[played.length - 1] === 's2:f' && !played.includes('s2:r'));
  t('sessions are separate', q.snapshot('s1').playing === null && q.snapshot('s2').playing?.event.name === 'f');
  q.forget('s2');
  await advanceTo(20_000);
  t('forgotten session is idle', q.snapshot('s2').playing === null);

  const path = await speakAlert('sess1', 'Ada just followed', async () => ({ kind: 'bytes', audio: Buffer.from('RIFFdata'), ext: '.wav' }), 1000);
  const clipId = path?.split('/').pop() ?? '';
  t('voice clip held under a random id', /^\/api\/sessions\/sess1\/alerts\/speech\/[0-9a-f]{32}$/.test(path ?? ''));
  t('clip served to its session only', speechClip('sess1', clipId, 2000)?.type === 'audio/wav' && speechClip('other', clipId, 2000) === null);
  t('clip expires', speechClip('sess1', clipId, 1000 + 3 * 60_000) === null);
  t('junk clip id refused', speechClip('sess1', '../etc', 2000) === null);
  const failing = await speakAlert('sess1', 'x', async () => { throw new Error('down'); });
  t('failing voice gives no clip', failing === null);
  const started = Date.now();
  const slow = await speakAlert('sess1', 'x', () => new Promise(() => undefined));
  t('slow voice gives up', slow === null && Date.now() - started >= SPEECH_TIMEOUT_MS - 50);
}

run().then(() => {
  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
  process.exit(failed ? 1 : 0);
}, (e: unknown) => { process.stdout.write(`FAIL crashed ${(e as Error).message}\n`); process.exit(1); });
