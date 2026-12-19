// Run: node --experimental-strip-types lib/edit/__checks__/background.check.mjs
// A camera's background in the editor (lib/edit/background.ts, backgroundView.ts, pictureOps.ts): stored the
// way the server cleans it (Off leaves the document exactly as before; screens never keep one); the preview's
// framing map is the picture's own placement (so the mask and the picture land where the export puts them);
// an image covers the tile like the export's scale-and-crop; the key colour's chroma; mask steadying.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const BG = await import('../background.ts');
const V = await import('../backgroundView.ts');
const P = await import('../picture.ts');
const O = await import('../pictureOps.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const doc = (more = {}) => ({ v: 1, format: 'landscape', clips: [{ id: 'k0', start: 0, end: 100 }], people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });

// Storing
const base = doc();
const on = O.setPicture(base, A, 'camera', { bg: { mode: 'blur' } });
t('a blur gets its default strength', JSON.stringify(on.people[A]) === '{"camera":{"bg":{"mode":"blur","blur":0.5}}}', JSON.stringify(on.people));
t('Off gives back the same document', JSON.stringify(O.setPicture(on, A, 'camera', { bg: undefined })) === JSON.stringify(base));
t('a screen never keeps a background', !O.setPicture(base, A, 'screen', { bg: { mode: 'blur' } }).people[A]);
const keyed = O.setPicture(base, A, 'camera', { exposure: 0.2, bg: { mode: 'color', color: '#ABCDEF', method: 'key', key: { color: '#00FF00', similarity: 3, smoothness: 0.1, spill: 0.5 } } });
t('green screen settings clamped, colours lower-cased, colour kept beside it', JSON.stringify(keyed.people[A].camera) === '{"exposure":0.2,"bg":{"mode":"color","method":"key","key":{"color":"#00ff00","similarity":0.6,"smoothness":0.1,"spill":0.5},"color":"#abcdef"}}', JSON.stringify(keyed.people[A].camera));
t('an image from outside Cue is not kept', BG.cleanBackground({ mode: 'image', image: 'https://x.example/a.png' })?.image === undefined);
t('an unknown mode is Off', BG.cleanBackground({ mode: 'sparkles' }) === undefined);

// The framing map equals the picture's placement, for every framing.
const src = { w: 1280, h: 720 };
const tile = { w: 640, h: 700 };
let worst = 0;
for (const p of [{}, { rotate: 90 }, { rotate: 180, flipH: true }, { rotate: 270, crop: { t: 0.1, r: 0, b: 0.2, l: 0.05 }, zoom: 1.6, fx: 0.2, fy: 0.8 }, { flipV: true, zoom: 2 }]) {
  const place = P.placement(p, src, tile, 'cover', p.zoom ?? 1, { fx: p.fx ?? 0.5, fy: p.fy ?? 0.5 });
  const m = V.framingAffine(place, p, src);
  for (const [x, y] of [[0, 0], [639, 0], [320, 350], [12, 699], [639, 699]]) {
    const want = V.tileToSource(place, p, src, x, y);
    worst = Math.max(worst, Math.abs(m[0] * x + m[1] * y + m[2] - want.u), Math.abs(m[3] * x + m[4] * y + m[5] - want.v));
  }
  // The tile's corners land inside the picture (a camera always covers its tile).
  const c = V.tileToSource(place, p, src, 0, 0);
  t(`tile corner inside the picture (${JSON.stringify(p)})`, c.u >= -1e-9 && c.u <= 1 + 1e-9 && c.v >= -1e-9 && c.v <= 1 + 1e-9, JSON.stringify(c));
}
t('framing map equals placement (rotations, flips, crop, zoom, focus)', worst < 1e-9, String(worst));
const plain = P.placement(undefined, src, { w: 1280, h: 720 }, 'cover', 1, { fx: 0.5, fy: 0.5 });
const id = V.framingAffine(plain, undefined, src);
t('untouched picture: tile pixel x/1280 reads u = x/1280', near(id[0], 1 / 1280) && near(id[2], 0) && near(id[4], 1 / 720));

// Image covers the tile, centred.
const cov = V.coverImage({ w: 1000, h: 1000 }, { w: 1600, h: 900 });
t('a square image covers a 16:9 tile, cropped top and bottom', near(cov.scale[0], 1) && near(cov.scale[1], 0.5625) && near(cov.offset[1], 0.21875), JSON.stringify(cov));

// Key colour chroma: the BT.709 values ffmpeg is given.
const k = V.keyUniforms({ mode: 'canvas', method: 'key', key: { color: '#00b140', similarity: 0.1, smoothness: 0.1, spill: 0 } });
t('key colour chroma for #00b140 (BT.709 limited)', k && k.uv[0] === BG.keyYuv('#00b140')[1] && !k.blue, JSON.stringify(k));
t('a blue screen spills in blue', V.keyUniforms({ mode: 'canvas', method: 'key', key: { color: '#0047bb', similarity: 0.1, smoothness: 0.1, spill: 0 } })?.blue === true);
t('grey has no chroma', JSON.stringify(BG.keyYuv('#808080')) === '[126,128,128]', JSON.stringify(BG.keyYuv('#808080')));
t('blur sigma follows the tile height', near(V.tileBlurSigma({ mode: 'blur', blur: 1 }, 720), 36));

// Mask steadying: flicker damped, motion followed, nothing before: as is.
const m0 = BG.steadyMask(null, Uint8Array.of(7, 8));
t('first mask kept as it is', m0[0] === 7 && m0[1] === 8);
const m1 = BG.steadyMask(Uint8Array.of(100, 0), Uint8Array.of(104, 255));
t('a 4-level wobble moves about half way; a jump is taken at once', m1[0] === 102 && m1[1] === 255, String([...m1]));

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall background checks passed');
