// Run: node --experimental-strip-types lib/edit/__checks__/picture.check.mjs
// Picture settings in the editor (lib/edit/pictureOps.ts, lib/edit/picture.ts): neutral values are
// left out and Reset gives back the very same document; per-source settings; punch-ins added,
// changed and removed; the framing window (crop, rotate, zoom, focus) and the punch-in's move;
// white balance from a clicked colour makes that colour grey; the preview's filter (pictureDisplay.ts)
// turned through the browser's video curve (macOS's or none) equals the plain colour on the file's values; the curve
// read from probe bars (videoTurn.ts).
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const P = await import('../picture.ts');
const O = await import('../pictureOps.ts');
const DSP = await import('../pictureDisplay.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => typeof a === 'number' && Math.abs(a - b) < e;
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const doc = (more = {}) => ({ v: 1, format: 'landscape', clips: [{ id: 'k0', start: 0, end: 100 }], people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });

// Storing
const base = doc();
const set = O.setPicture(base, A, 'camera', { exposure: 0.5, zoom: 1, fx: 0.5, crop: { t: 0, r: 0, b: 0, l: 0 } });
t('neutral values left out', JSON.stringify(set.people[A]) === '{"camera":{"exposure":0.5}}', JSON.stringify(set.people));
const reset = O.setPicture(set, A, 'camera', {});
t('Reset gives back the same document (no empty person left)', JSON.stringify(reset) === JSON.stringify(base));
const muted = { ...base, people: { [A]: { muted: true } } };
t('Reset keeps the person\'s other settings', JSON.stringify(O.setPicture(O.setPicture(muted, A, 'camera', { tint: 0.2 }), A, 'camera', undefined).people[A]) === '{"muted":true}');
const own = O.setOwnFor(set, A, 'src1', true);
t('own settings for a source start as a copy', O.pictureOf(own, A, 'camera', 'src1')?.exposure === 0.5 && O.hasOwnFor(own, A, 'src1'));
const changed = O.setPicture(own, A, 'camera', { exposure: -1 }, 'src1');
t('changing one source leaves the others', O.pictureOf(changed, A, 'camera', 'src1')?.exposure === -1 && O.pictureOf(changed, A, 'camera', null)?.exposure === 0.5 && O.pictureOf(changed, A, 'camera', 'src2')?.exposure === 0.5);
t('dropping own settings folds back', !('bySource' in O.setOwnFor(changed, A, 'src1', false).people[A]));

// Punch-ins
const z = O.addZoom(base, { start: 10, end: 13, scale: 9, ease: 0.4, person: A });
t('punch-in added, scale held to 3', z && z.doc.zooms.length === 1 && z.doc.zooms[0].scale === 3);
const z2 = O.updateZoom(z.doc, z.id, { ease: undefined, scale: 1.5 });
t('cut instead of smooth: no ease kept', !('ease' in z2.zooms[0]) && z2.zooms[0].scale === 1.5);
t('removing the last punch-in removes the key', !('zooms' in O.removeZoom(z2, z.id)));
t('too short: not added', O.addZoom(base, { start: 10, end: 10.05, scale: 1.3 }) === null);
const zz = [{ id: 'a', start: 10, end: 14, scale: 2, ease: 0.5, fx: 0.2 }];
t('punch moves in smoothly: half way at a quarter of its ease', near(P.viewAt({}, zz, A, 10.25).zoom, 1.5) && near(P.viewAt({}, zz, A, 12).zoom, 2) && near(P.viewAt({}, zz, A, 14).zoom, 1));
t('focus slides to the punch-in\'s own', near(P.viewAt({}, zz, A, 12).fx, 0.2) && near(P.viewAt({}, zz, A, 10.25).fx, 0.35));
t('a punch-in for someone else does not apply', P.viewAt({}, [{ ...zz[0], person: 'b' }], A, 12).zoom === 1);

// Framing window
const src = { w: 1920, h: 1080 };
const plain = P.placement(undefined, src, { w: 640, h: 360 }, 'cover', 1, { fx: 0.5, fy: 0.5 });
t('no settings: the picture fills the tile exactly', near(plain.left, 0) && near(plain.top, 0) && near(plain.width, 640) && near(plain.height, 360));
const zoomed = P.placement({}, src, { w: 640, h: 360 }, 'cover', 2, { fx: 1, fy: 0.5 });
t('zoom 2 with focus at the right edge shows the right half', near(zoomed.crop.x, 960) && near(zoomed.crop.w, 960) && near(zoomed.left, -640));
const turned = P.placement({ rotate: 90 }, src, { w: 360, h: 640 }, 'cover', 1, { fx: 0.5, fy: 0.5 });
t('turned a quarter: a wide file fills an upright tile', near(turned.width, 360) && near(turned.height, 640));
const cropped = P.placement({ crop: { t: 0.1, r: 0.2, b: 0.1, l: 0.2 } }, src, { w: 640, h: 360 }, 'cover', 1, { fx: 0.5, fy: 0.5 });
t('crop: the kept part fills the tile', near(cropped.crop.x, 384, 1e-3) && near(cropped.crop.w, 1152, 1e-3));
const screen = P.placement({}, { w: 1000, h: 1000 }, { w: 640, h: 360 }, 'contain', 1, { fx: 0.5, fy: 0.5 });
t('a screen fits inside its tile, centred', near(screen.width, 360) && near(screen.left, 140));

// Colour
const wb = P.whiteBalanceFrom([0.9, 0.75, 0.55]);
const out = P.applyColor({ wb }, [0.9, 0.75, 0.55]);
t('white balance makes the clicked colour grey', Math.max(...out) - Math.min(...out) < 0.01, out.map((v) => v.toFixed(3)).join(','));
t('too dark to tell: no white balance', P.whiteBalanceFrom([0.02, 0.01, 0.0]) === null);
t('neutral picture changes nothing', [0, 0.2, 0.5, 0.9].every((v) => near(P.applyColor({}, [v, v, v])[0], v, 1e-9)));
t('contrast never clips the ends', near(P.applyColor({ contrast: 1 }, [1, 1, 1])[0], 1) && near(P.applyColor({ contrast: 1 }, [0, 0, 0])[0], 0));

// The preview's filter: the drawn picture, through the filter, is the drawn picture of the coloured file,
// for macOS Chrome's turn and for none (Linux Chrome), whichever this browser measures (videoTurn.ts).
const VT = await import('../videoTurn.ts');
const pic = { exposure: 0.4, temperature: 0.3 };
for (const [name, points] of [['macOS turn', VT.MAC_TURN], ['no turn', VT.NO_TURN]]) {
  const spec = DSP.filterSpec(pic, false, points);
  let worst = 0;
  for (let i = 0; i <= 255; i += 5) {
    const raw = i / 255;
    const drawn = DSP.displayTurn(raw, points);
    const k = Math.round(drawn * 255);
    const filtered = spec.last[Math.round(spec.first[0][k] * 255)];
    const wanted = DSP.displayTurn(P.applyColor(pic, [raw, raw, raw])[0], points);
    worst = Math.max(worst, Math.abs(filtered - wanted) * 255);
  }
  t(`${name}: preview filter on what the browser draws = the browser drawing the coloured file, within 3 levels`, worst <= 3, `${worst.toFixed(2)} levels`);
  t(`${name}: turn and its inverse agree`, [0.1, 0.3, 0.5, 0.8].every((v) => near(DSP.displayUnturn(DSP.displayTurn(v, points), points), v, 0.01)));
}
t('no turn: the preview filter is the plain colour', (() => { const a = DSP.filterSpec(pic, false, VT.NO_TURN); const b = DSP.filterSpec(pic, true); return a.first.every((ch, c) => ch.every((v, i) => near(v, b.first[c][i], 1e-9))) && a.last.every((v, i) => near(v, i / 255, 1e-9)); })());

// Measuring the turn (videoTurn.ts pointsFromSamples): bars read on a canvas (the file's values) and through WebGPU (shown).
const bars = Array.from({ length: 32 }, (_, i) => Math.round((i * 255) / 31));
const macShown = bars.map((v) => Math.round(DSP.displayTurn(v / 255, VT.MAC_TURN) * 255));
const measured = VT.pointsFromSamples(bars, macShown);
t('macOS readings give a curve within a level of the stored one', [16, 64, 128, 200].every((v) => Math.abs(DSP.displayTurn(v / 255, measured) - DSP.displayTurn(v / 255, VT.MAC_TURN)) * 255 <= 1.5));
t('Linux readings (within 2 levels) give no turn', VT.pointsFromSamples(bars, bars.map((v, i) => v + (i % 3) - 1)) === VT.NO_TURN);
t('too few readings give no turn', VT.pointsFromSamples([1, 2], [3, 4]) === VT.NO_TURN);

// Each source's kind from its first 4 KB (videoTurn.ts kindOfBytes), on the bundled probes themselves.
const { readFileSync } = await import('node:fs');
const head = (f) => new Uint8Array(readFileSync(new URL(`../../../public/media/${f}`, import.meta.url)).subarray(0, 4096));
t('probe kinds: MP4 is H.264, the WebMs VP9 and VP8', VT.kindOfBytes(head('video-turn-probe.mp4')) === 'h264' && VT.kindOfBytes(head('video-turn-probe-vp9.webm')) === 'vp9' && VT.kindOfBytes(head('video-turn-probe-vp8.webm')) === 'vp8');
t('a WebM that names no codec in its head counts as VP9 (Chrome records VP9 first)', VT.kindOfBytes(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0])) === 'vp9');
t('without a measurement VP8 is never turned', VT.videoTurn('vp8').points === VT.NO_TURN);
t('a curve from readings is increasing and ends at 0 and 255', measured[0][0] === 0 && measured.at(-1)[0] === 255 && measured.every((p, i) => i === 0 || (p[0] > measured[i - 1][0] && p[1] >= measured[i - 1][1])));

if (fail) { console.log(`${fail} FAILED`); process.exit(1); }
console.log('ALL PASS');
