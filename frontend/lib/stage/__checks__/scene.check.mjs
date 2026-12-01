// Run: node --experimental-strip-types lib/stage/__checks__/scene.check.mjs
// scene.ts imports './alerts' without an extension (Next resolves it); add .ts here.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const { placePeople, cropBox, newLayer } = await import('../scene.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };
const H = { key: 'h', name: 'Host', host: true }, A = { key: 'a', name: 'Ann' }, B = { key: 'b', name: 'Bo', speaking: true }, C = { key: 'c', name: 'Cy' };
const people = [H, A, B, C];
const cam = { ...newLayer('person'), id: 'cam', props: { bind: 'host' } };
const g1 = { ...newLayer('person'), id: 'g1', props: { bind: 'guest-1' } };
const grid = { ...newLayer('grid'), id: 'grid' };
const m = placePeople({ id: 's', name: 's', layers: [newLayer('color'), cam, g1, grid] }, people);
t('host layer gets the host', m.get('cam')[0].key === 'h');
t('guest-1 is the first non-host', m.get('g1')[0].key === 'a');
t('grid gets everyone not placed', m.get('grid').map((p) => p.key).join() === 'b,c', m.get('grid').map((p) => p.key).join());
const sp = { ...newLayer('person'), id: 'sp', props: { bind: 'speaker' } };
const m2 = placePeople({ id: 's', name: 's', layers: [sp, grid] }, people);
t('speaker layer shows the active speaker', m2.get('sp')[0].key === 'b');
t('speaker layer does not remove them from the grid', m2.get('grid').length === 4);
const m3 = placePeople({ id: 's', name: 's', layers: [{ ...g1, props: { bind: 'guest-9' } }] }, people);
t('missing guest leaves the layer empty', m3.get('g1').length === 0);
const hidden = placePeople({ id: 's', name: 's', layers: [{ ...cam, visible: false }, grid] }, people);
t('hidden person layer does not take anyone', hidden.get('grid').length === 4);
const c = cropBox({ t: 0, r: 25, b: 0, l: 25 });
t('crop 25% each side doubles width and shifts left by half', c.width === '200%' && c.left === '-50%', JSON.stringify(c));
t('no crop is identity', JSON.stringify(cropBox({ t: 0, r: 0, b: 0, l: 0 })) === JSON.stringify({ left: '0%', top: '0%', width: '100%', height: '100%' }));
process.exit(fail ? 1 : 0);
