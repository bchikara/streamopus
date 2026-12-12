// Run: node --experimental-strip-types lib/video/__checks__/live-framing.check.mjs
// Live auto-framing (lib/video/liveFraming.ts): still zone, dwell, a spring with no overshoot, zoom
// within limits, the crop inside the picture, and back to the whole picture when nobody is seen.
import {
  FRAMING_RULES, cropOf, facesFrom, initialFraming, letGo, mainFace, observe, springStep, stepFraming,
} from '../liveFraming.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };

/** Runs `seconds` at 30 fps with a detection every 200 ms of `face(t)`; returns every crop. */
function run(s, seconds, face, t0 = 0) {
  const crops = [];
  for (let i = 0; i <= seconds * 30; i++) {
    const t = t0 + i / 30;
    if (i % 6 === 0) observe(s, face(t), t);
    stepFraming(s, 1 / 30);
    crops.push(cropOf(s));
  }
  return crops;
}

const face = (x, y = 0.45, w = 0.15) => ({ x, y, w, h: w * 1.3 });

const s = initialFraming();
run(s, 4, () => face(0.62));
const settled = cropOf(s);
const z = 1 / settled.w;
ok('first sight frames the face (centre near it)', Math.abs(settled.x + settled.w / 2 - 0.62) < 0.02, settled);
ok('zoom aims for the face share and stays within the limit', z > 1.5 && z <= FRAMING_RULES.maxZoom + 1e-9, z);

const before = { gx: s.gx, gy: s.gy };
run(s, 2, () => face(0.62 + 0.05 / z), 4);
ok('a small move inside the still zone does not pan', s.gx === before.gx && s.gy === before.gy, { before, after: { gx: s.gx, gy: s.gy } });

const s2 = initialFraming();
run(s2, 3, () => face(0.4));
observe(s2, face(0.7), 3.0);
observe(s2, face(0.4), 3.2);
observe(s2, face(0.4), 3.4);
ok('a quick lean out and back (shorter than the dwell) never pans', Math.abs(s2.gx - 0.4) < 1e-9, s2.gx);
observe(s2, face(0.7), 4.0);
observe(s2, face(0.7), 4.2);
ok('not yet moved before the dwell', Math.abs(s2.gx - 0.4) < 1e-9, s2.gx);
observe(s2, face(0.7), 4.6);
ok('moved after the dwell', Math.abs(s2.gx - 0.7) < 1e-9, s2.gx);

const xs = run(s2, 4, () => face(0.7), 4.6).map((c) => c.x + c.w / 2);
const target = cropOf({ ...s2, x: s2.gx, y: s2.gy, z: s2.gz }).x + cropOf({ ...s2, x: s2.gx, y: s2.gy, z: s2.gz }).w / 2;
ok('the pan glides with no overshoot', xs.every((x) => x <= target + 1e-6), { max: Math.max(...xs), target });
const steps = xs.slice(1).map((x, i) => Math.abs(x - xs[i]));
ok('and no jump between two frames (under 2% of the picture)', Math.max(...steps) < 0.02, Math.max(...steps));

const edge = initialFraming();
run(edge, 4, () => face(0.98, 0.02));
const c = cropOf(edge);
ok('the crop stays inside the picture', c.x >= 0 && c.y >= 0 && c.x + c.w <= 1 + 1e-9 && c.y + c.h <= 1 + 1e-9, c);

const tiny = initialFraming();
run(tiny, 3, () => face(0.3, 0.5, 0.01));
ok('a face too small to frame is ignored', cropOf(tiny).w === 1, cropOf(tiny));
ok('mainFace picks the biggest', mainFace([face(0.2, 0.5, 0.1), face(0.8, 0.5, 0.2)]).x === 0.8);

const lost = initialFraming();
run(lost, 3, () => face(0.3));
run(lost, 1, () => null, 3);
ok('a short loss holds the frame', lost.gz > 1, lost.gz);
run(lost, 5, () => null, 4);
ok('nobody seen for a while: back to the whole picture', Math.abs(cropOf(lost).w - 1) < 0.02, cropOf(lost));

const off = initialFraming();
run(off, 3, () => face(0.3));
letGo(off);
run(off, 5, () => null, 100);
ok('turned off: eases back to the whole picture', Math.abs(cropOf(off).w - 1) < 0.02 && !Number.isFinite(off.lastSeen), cropOf(off));

let x = 0; let v = 0;
for (let i = 0; i < 300; i++) [x, v] = springStep(x, v, 1, 3.5, 1 / 30);
ok('the spring settles on its goal', Math.abs(x - 1) < 1e-3, x);
const pix = facesFrom([{ originX: 100, originY: 50, width: 200, height: 260 }], 1000, 500);
ok('detector boxes become shares of the picture', pix[0].x === 0.2 && pix[0].y === 0.36 && pix[0].w === 0.2 && pix[0].h === 0.52, pix);
ok('a frame with no size gives no faces', facesFrom([{ originX: 1, originY: 1, width: 1, height: 1 }], 0, 0).length === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
