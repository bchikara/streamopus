// Run: node --experimental-strip-types lib/video/__checks__/camera-look.check.mjs
// Studio camera colour, looks and touch up (lib/video/cameraLook.ts): saved values, per-camera memory,
// and the baked table the live shader reads (the same maths as the editor's looks).
import {
  BAKE_SIZE, DEFAULT_CAMERA_KEY, MAX_REMEMBERED_CAMERAS, NEUTRAL_LOOK, bakeLook, colourNeutral, gradeColour, lookForCamera,
  lookNeutral, parseCameraLook, parseCameraLooks, withCameraLook,
} from '../cameraLook.ts';
import { applyLook, builtinLut } from '../../edit/looks.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;

// Saved values
ok('damaged value is neutral', lookNeutral(parseCameraLook('warm')) && lookNeutral(parseCameraLook(null)) && lookNeutral(parseCameraLook([1])));
const clamped = parseCameraLook({ brightness: 5, contrast: -9, warmth: 0.3333333, smooth: 2, lookAmount: -1, lookId: 'film' });
ok('out of range values are held to their limits', clamped.brightness === 1 && clamped.contrast === -1 && clamped.smooth === 1 && clamped.lookAmount === 0, clamped);
ok('values rounded to 3 places', clamped.warmth === 0.333, clamped);
ok('unknown look id dropped', parseCameraLook({ lookId: 'sparkle' }).lookId === null && parseCameraLook({ lookId: 'lut:../../etc' }).lookId === null);
ok('imported look id kept', parseCameraLook({ lookId: 'lut:0123456789abcdef01234567' }).lookId === 'lut:0123456789abcdef01234567');
ok('NaN dropped', parseCameraLook({ brightness: Number.NaN }).brightness === 0);
ok('a look at intensity 0 is colour-neutral', colourNeutral({ ...NEUTRAL_LOOK, lookId: 'warm', lookAmount: 0 }));
ok('touch up alone is not neutral', !lookNeutral({ ...NEUTRAL_LOOK, smooth: 0.4 }) && colourNeutral({ ...NEUTRAL_LOOK, smooth: 0.4 }));

// Per camera
const warm = { ...NEUTRAL_LOOK, warmth: 0.5 };
let looks = withCameraLook({}, 'cam-a', warm);
ok('remembered for its camera', lookForCamera(looks, 'cam-a').warmth === 0.5);
ok('another camera with no default starts neutral', lookNeutral(lookForCamera(looks, 'cam-b')));
looks = withCameraLook(looks, null, { ...NEUTRAL_LOOK, contrast: 0.2 });
ok('no deviceId uses the default key', looks[DEFAULT_CAMERA_KEY]?.contrast === 0.2);
ok('a new camera falls back to the default camera', lookForCamera(looks, 'cam-new').contrast === 0.2);
looks = withCameraLook(looks, 'cam-a', NEUTRAL_LOOK);
ok('a camera set back to neutral is forgotten', !('cam-a' in looks));
let many = {};
for (let i = 0; i < MAX_REMEMBERED_CAMERAS + 5; i++) many = withCameraLook(many, `cam-${i}`, warm);
ok('at most MAX_REMEMBERED_CAMERAS kept, the oldest dropped', Object.keys(many).length === MAX_REMEMBERED_CAMERAS && !('cam-0' in many) && `cam-${MAX_REMEMBERED_CAMERAS + 4}` in many);
ok('parse drops a damaged entry shape', lookNeutral(parseCameraLooks({ x: 'bad' }).x) && Object.keys(parseCameraLooks('bad')).length === 0);

// The baked table
const id = bakeLook(NEUTRAL_LOOK, null);
let maxErr = 0;
for (let i = 0; i < id.data.length; i += 3) {
  const n = i / 3;
  const r = (n % BAKE_SIZE) / (BAKE_SIZE - 1);
  const g = (Math.floor(n / BAKE_SIZE) % BAKE_SIZE) / (BAKE_SIZE - 1);
  const b = Math.floor(n / (BAKE_SIZE * BAKE_SIZE)) / (BAKE_SIZE - 1);
  maxErr = Math.max(maxErr, Math.abs(id.data[i] - r), Math.abs(id.data[i + 1] - g), Math.abs(id.data[i + 2] - b));
}
ok('neutral bakes to the identity table (red fastest)', id.size === BAKE_SIZE && id.data.length === BAKE_SIZE ** 3 * 3 && maxErr < 1e-5, maxErr);

const grey = [0.5, 0.5, 0.5];
const warmer = gradeColour({ ...NEUTRAL_LOOK, warmth: 0.6 }, null, grey);
ok('warmth: more red, less blue on a grey', warmer[0] > 0.52 && warmer[2] < 0.48, warmer);
const cooler = gradeColour({ ...NEUTRAL_LOOK, warmth: -0.6 }, null, grey);
ok('cool: more blue, less red', cooler[2] > 0.52 && cooler[0] < 0.48, cooler);
const brighter = gradeColour({ ...NEUTRAL_LOOK, brightness: 0.5 }, null, grey);
ok('brightness lifts the midtones', brighter[1] > 0.55, brighter);
const black = gradeColour({ ...NEUTRAL_LOOK, brightness: 0.5, contrast: 0.5 }, null, [0, 0, 0]);
ok('black stays black (never lifted)', black.every((v) => v < 1e-6), black);
const contrasty = gradeColour({ ...NEUTRAL_LOOK, contrast: 0.6 }, null, [0.3, 0.3, 0.3]);
ok('contrast darkens a shadow', contrasty[0] < 0.3, contrasty);

const film = builtinLut('film');
const c = [0.62, 0.41, 0.33];
const viaEditor = applyLook(film, 0.7, c);
const viaCamera = gradeColour({ ...NEUTRAL_LOOK, lookId: 'film', lookAmount: 0.7 }, film, c);
ok('a look alone matches the editor (lib/edit/looks applyLook)', viaEditor.every((v, i) => near(v, viaCamera[i])), { viaEditor, viaCamera });
const noLut = gradeColour({ ...NEUTRAL_LOOK, lookId: 'film', lookAmount: 1 }, null, c);
ok('a look whose table could not load leaves the colour as is', noLut.every((v, i) => near(v, c[i])), noLut);
const baked = bakeLook({ ...NEUTRAL_LOOK, warmth: 0.4, lookId: 'mono', lookAmount: 1 }, builtinLut('mono'));
ok('every baked value is within 0..1', baked.data.every((v) => v >= 0 && v <= 1));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
