// Run: node --experimental-strip-types lib/edit/__checks__/looks.check.mjs
// Looks in the editor (lib/edit/looks.ts, pictureOps.ts): stored the way the server cleans them (None leaves the
// document exactly as before, screens never keep one, intensity 0..1 left out at 100%); .cube reading (sizes,
// domain, comments, 1D, refusals); tetrahedral interpolation reproduces a linear LUT; intensity 0 changes nothing and mixing the LUT equals mixing the picture; built-ins keep
// greys neutral (except where they mean to tint) and move skin less than other colours.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const L = await import('../looks.ts');
const O = await import('../pictureOps.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const doc = (more = {}) => ({ v: 1, format: 'landscape', clips: [{ id: 'k0', start: 0, end: 100 }], people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });

// Storing
const base = doc();
const warm = O.setPicture(base, A, 'camera', { look: { id: 'warm', amount: 1 } });
t('a built-in stored, full intensity left out', JSON.stringify(warm.people[A]) === '{"camera":{"look":{"id":"warm"}}}', JSON.stringify(warm.people));
t('None gives back the same document', JSON.stringify(O.setPicture(warm, A, 'camera', {})) === JSON.stringify(base));
const half = O.setPicture(base, A, 'camera', { look: { id: `lut:${'F'.repeat(24)}`, amount: 0.12345 } });
t('imported id lowercased, intensity rounded', JSON.stringify(half.people[A].camera.look) === JSON.stringify({ id: `lut:${'f'.repeat(24)}`, amount: 0.123 }));
t('intensity held to 0..1', O.cleanPicture({ look: { id: 'film', amount: -3 } }).look.amount === 0 && !('amount' in O.cleanPicture({ look: { id: 'film', amount: 9 } }).look));
t('unknown look dropped', O.cleanPicture({ look: { id: 'sepia' } }) === undefined && O.cleanPicture({ look: { id: 'lut:xyz' } }) === undefined);
t('a screen keeps no look', !O.setPicture(base, A, 'screen', { look: { id: 'mono' }, exposure: 0.5 }).people[A].screen.look);

// .cube
const rows = (lut) => { const out = []; for (let i = 0; i < lut.data.length; i += 3) out.push(`${lut.data[i]} ${lut.data[i + 1]} ${lut.data[i + 2]}`); return out.join('\n'); };
const id5 = L.lutFrom(5, (c) => c);
t('3D cube with comments and TITLE', (() => { const r = L.parseCube(`# hi\nTITLE "x"\nLUT_3D_SIZE 5\n${rows(id5)}\n`); return r.ok && r.title === 'x' && r.lut.size === 5; })());
t('wrong count refused', !L.parseCube(`LUT_3D_SIZE 5\n${rows(L.lutFrom(4, (c) => c))}\n`).ok);
t('size 66 refused', !L.parseCube(`LUT_3D_SIZE 66\n0 0 0\n`).ok);
t('1D table read', L.parseCube('LUT_1D_SIZE 2\n0 0 0\n1 1 1\n').ok);

// Interpolation
const linear = L.lutFrom(9, ([r, g, b]) => [0.2 + 0.5 * r + 0.1 * g, 0.3 * b + 0.4 * g, 0.9 * r * 0 + 0.7 * b]);
let worst = 0;
for (let i = 0; i < 500; i++) { const c = [Math.random(), Math.random(), Math.random()]; const v = L.lutAt(linear, c); worst = Math.max(worst, Math.abs(v[0] - (0.2 + 0.5 * c[0] + 0.1 * c[1])), Math.abs(v[2] - 0.7 * c[2])); }
t('tetrahedral reproduces a linear LUT', worst < 1e-6, worst.toFixed(8));
const film = L.builtinLut('film');
t('intensity 0 changes nothing', [0.1, 0.5, 0.93].every((v) => Math.abs(L.applyLook(film, 0, [v, 0.2, 0.7])[0] - v) < 1e-9));
let mix = 0;
for (let i = 0; i < 300; i++) { const c = [Math.random(), Math.random(), Math.random()]; const a = L.applyLook(film, 0.35, c); const b = L.lutAt(L.mixLut(film, 0.35), c); mix = Math.max(mix, ...a.map((v, k) => Math.abs(v - b[k]))); }
t('mixing the LUT = mixing the picture', mix < 1e-5, mix.toExponential(2));

// Built-ins
const grey = (id) => { let w = 0; for (const v of [0.2, 0.5, 0.8]) { const o = L.lutAt(L.builtinLut(id), [v, v, v]); w = Math.max(w, Math.abs(o[0] - o[1]), Math.abs(o[1] - o[2])); } return w; };
for (const id of ['mono', 'punchy', 'soft']) t(`${id}: greys stay grey`, grey(id) < 0.004, grey(id).toFixed(4));
const chroma = (c) => Math.max(...c) - Math.min(...c);
const skin = [194 / 255, 150 / 255, 130 / 255];
const sky = [98 / 255, 122 / 255, 157 / 255];
const gain = (id, c) => chroma(L.lutAt(L.builtinLut(id), c)) / chroma(c);
t('punchy: skin gains less saturation than a muted blue', gain('punchy', skin) < gain('punchy', sky), `${gain('punchy', skin).toFixed(2)} vs ${gain('punchy', sky).toFixed(2)}`);
t('skin reads as skin, sky does not', L.skinWeight(skin) > 0.5 && L.skinWeight(sky) < 0.05, `${L.skinWeight(skin).toFixed(2)} ${L.skinWeight(sky).toFixed(2)}`);
t('every built-in is a 33-point cube in 0..1', L.BUILTIN_LOOKS.every((b) => { const l = L.builtinLut(b.id); return l.size === 33 && l.data.every((v) => v >= 0 && v <= 1); }));

console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
