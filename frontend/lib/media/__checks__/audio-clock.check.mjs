// Run: node --experimental-strip-types lib/media/__checks__/audio-clock.check.mjs
// The "computer's sound is paused" decision: a running clock passes, a clock frozen at 0.005 s (lid closed,
// built-in speakers) is stalled, a suspended context only needs a click and is never reported as stalled,
// and the probe and shared result behave with a stand-in AudioContext.
const A = await import('../audioClock.ts');
let fail = 0;
let n = 0;
const t = (name, ok, extra = '') => { n++; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra !== '' ? '  ' + JSON.stringify(extra) : '')); };

t('a clock that kept up is running', A.judgeAudioClock('running', 1.49, 1500) === 'running');
t('a clock that ran a little slow under timer lag is still running', A.judgeAudioClock('running', 1.05, 1500) === 'running');
t('a clock frozen at 0.005 s is stalled', A.judgeAudioClock('running', 0, 1500) === 'stalled');
t('a clock that barely moved is stalled', A.judgeAudioClock('running', 0.2, 1500) === 'stalled');
t('suspended (waiting for a click) is not stalled', A.judgeAudioClock('suspended', 0, 1500) === 'suspended');
t('a closed context is unknown', A.judgeAudioClock('closed', 0, 1500) === 'unknown');
t('too short a wait is not judged', A.judgeAudioClock('running', 0, 100) === 'unknown');
t('a broken reading is not judged', A.judgeAudioClock('running', Number.NaN, 1500) === 'unknown');

t('no-sound failure explained only when stalled', A.explainNoSound('stalled') === A.SOUND_PAUSED_MESSAGE && A.explainNoSound('running') === null && A.explainNoSound('suspended') === null);
t('studio: nothing while running', A.soundNotice('running', true) === 'none');
t('studio: nothing while suspended', A.soundNotice('suspended', false) === 'none');
t('studio: calm line when stalled', A.soundNotice('stalled', false) === 'paused');
t('studio: lossless warning when stalled during a lossless take', A.soundNotice('stalled', true) === 'lossless');
t('the line names the fix', /laptop lid/.test(A.SOUND_PAUSED_MESSAGE) && /speakers\/headphones/.test(A.SOUND_PAUSED_MESSAGE));

const seen = [];
const off = A.subscribeAudioClock((s) => seen.push(s));
A.reportAudioClock('stalled');
A.reportAudioClock('stalled');
A.reportAudioClock('running');
off();
A.reportAudioClock('unknown');
t('shared result notifies once per change and stops after unsubscribe', JSON.stringify(seen) === '["stalled","running"]', seen);

// Stand-in AudioContext: `advance` seconds per real second, starting in `state`.
function fakeContext({ advance, state, resumes }) {
  return class {
    constructor() { this.state = state; this.born = performance.now(); }
    get currentTime() { return 0.005 + ((performance.now() - this.born) / 1000) * advance; }
    resume() { if (resumes) this.state = 'running'; return resumes ? Promise.resolve() : new Promise(() => {}); }
    close() { this.state = 'closed'; return Promise.resolve(); }
  };
}
globalThis.window = { AudioContext: fakeContext({ advance: 1, state: 'running', resumes: true }) };
t('probe: a working clock is running', (await A.probeAudioClock(600)) === 'running' && A.getAudioClock() === 'running');
globalThis.window = { AudioContext: fakeContext({ advance: 0, state: 'running', resumes: true }) };
t('probe: a frozen clock is stalled', (await A.probeAudioClock(600)) === 'stalled' && A.getAudioClock() === 'stalled');
globalThis.window = { AudioContext: fakeContext({ advance: 1, state: 'suspended', resumes: false }) };
t('probe: a context waiting for a click is suspended, not stalled', (await A.probeAudioClock(600)) === 'suspended');
globalThis.window = { AudioContext: fakeContext({ advance: 1, state: 'suspended', resumes: true }) };
t('probe: a context that resumes is then measured', (await A.probeAudioClock(600)) === 'running');
const [p1, p2] = [A.probeAudioClock(600), A.probeAudioClock(600)];
t('probe: calls at the same time share one check', p1 === p2);
await p1;
delete globalThis.window;
t('probe: no Web Audio is unsupported', (await A.probeAudioClock(600)) === 'unsupported');

console.log(`\n${n - fail}/${n} passed`);
if (fail) process.exit(1);
