// Run: node --experimental-strip-types lib/edit/__checks__/versions.check.mjs
// What a version would change, in plain words (lib/edit/versionDiff.ts).
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const V = await import('../versionDiff.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });
const NOW = doc([[0, 10], [20, 30], [50, 60]], { captions: { on: true, style: 'clean' } });
t('the same document says so', V.versionSummaryLine(NOW, NOW, 100) === 'Same as now');
const OLD = doc([[0, 100]]);
const line = V.versionSummaryLine(OLD, NOW, 100);
t('an earlier, uncut version: longer, fewer cuts, captions off', line === '1 min 10 s longer, 3 cuts fewer, captions off', line);
const SOUND = { id: 's', src: '/api/setups/assets/x.mp3', name: 'x', at: 0, start: 0, end: 5, volume: 0.15 };
const withSound = { ...NOW, sounds: [SOUND], format: 'square' };
t('formats and sounds are named', V.describeVersion(withSound, NOW, 100).join('|') === 'square instead of landscape|1 sound more', V.describeVersion(withSound, NOW, 100).join('|'));
t('same counts but changed settings are still noticed', V.describeVersion({ ...NOW, sounds: [{ ...SOUND, volume: 1 }] }, { ...NOW, sounds: [SOUND] }, 100).includes('sounds set differently'));
t('reordered clips with the same cuts read as different cuts', V.describeVersion(doc([[20, 30], [0, 10], [50, 60]], { captions: NOW.captions }), NOW, 100).join('|') === 'different cuts');
const D = await import('../doc.ts');
let many = doc([[0, 100]]);
for (const [a, b] of [[90, 92], [70, 72], [50, 52], [30, 32], [10, 12]]) many = D.deleteRange(many, a, b);
t('removing five silences at once is a big step', V.isBigStep(doc([[0, 100]]), many));
t('one cut is not', !V.isBigStep(doc([[0, 100]]), D.deleteRange(doc([[0, 100]]), 10, 12)));
const laid = { ...NOW, layouts: [0, 5, 9, 15].map((at, i) => ({ id: `l${i}`, at, kind: 'speaker' })) };
t('following the speaker (many layout sections at once) is a big step', V.isBigStep(NOW, laid));
process.exit(fail ? 1 : 0);
