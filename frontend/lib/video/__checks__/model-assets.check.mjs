// Run: node --experimental-strip-types lib/video/__checks__/model-assets.check.mjs
// The camera-effect models and MediaPipe WASM are vendored under public/mediapipe and pinned by
// public/mediapipe/MANIFEST.json. Fails when a file is missing, changed or unlisted, when the
// installed @mediapipe/tasks-vision is not the vendored version, when code points at Google's
// model bucket or a CDN again, or when the build is set to write into public/mediapipe.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { FACE_DETECTOR, SELFIE_SEGMENTER, SELFIE_SEGMENTER_LANDSCAPE, TASKS_VISION_VERSION, TASKS_VISION_WASM, segmenterModelFor } from '../modelAssets.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND = path.resolve(here, '../../..');
const DIR = path.join(FRONTEND, 'public/mediapipe');
const require = createRequire(path.join(FRONTEND, 'package.json'));

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '—', JSON.stringify(got)); } };

const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'MANIFEST.json'), 'utf8'));
const listed = new Set(manifest.files.map((f) => f.path));

for (const f of manifest.files) {
  const file = path.join(DIR, f.path);
  if (!fs.existsSync(file)) { ok(`${f.path} is present`, false, 'missing'); continue; }
  const bytes = fs.readFileSync(file);
  const sum = crypto.createHash('sha256').update(bytes).digest('hex');
  ok(`${f.path} matches its pinned sha256 and size`, sum === f.sha256 && bytes.length === f.bytes, { sum, bytes: bytes.length });
}

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.relative(DIR, path.join(dir, e.name))]));
const extra = walk(DIR).filter((p) => p !== 'MANIFEST.json' && !listed.has(p.split(path.sep).join('/')));
ok('no unlisted file under public/mediapipe', extra.length === 0, extra);

let installed = null;
try { installed = JSON.parse(fs.readFileSync(path.join(path.dirname(require.resolve('@mediapipe/tasks-vision')), 'package.json'), 'utf8')).version; } catch { installed = null; }
ok('installed @mediapipe/tasks-vision is the vendored version', installed === TASKS_VISION_VERSION && manifest.packages['@mediapipe/tasks-vision'] === TASKS_VISION_VERSION, { installed, code: TASKS_VISION_VERSION, manifest: manifest.packages });

let lkPin = null;
try { lkPin = JSON.parse(fs.readFileSync(path.join(path.dirname(require.resolve('@livekit/track-processors')), '..', 'package.json'), 'utf8')).dependencies['@mediapipe/tasks-vision']; } catch { lkPin = null; }
ok('LiveKit track-processors runs the same tasks-vision build', lkPin === null || lkPin === TASKS_VISION_VERSION, lkPin);

const wasmDir = TASKS_VISION_WASM.replace(/^\/mediapipe\//, '');
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm']) {
  ok(`runtime ${f} is listed where the code loads it`, listed.has(`${wasmDir}/${f}`), `${wasmDir}/${f}`);
}
for (const url of [FACE_DETECTOR, SELFIE_SEGMENTER, SELFIE_SEGMENTER_LANDSCAPE, segmenterModelFor('full'), segmenterModelFor('low')]) {
  ok(`${url} is same-origin and listed`, url.startsWith('/mediapipe/') && listed.has(url.replace(/^\/mediapipe\//, '')), url);
}

// No code path may fetch the models or runtime from Google or a CDN again.
const FAR = /storage\.googleapis\.com\/mediapipe|cdn\.jsdelivr\.net\/npm\/@mediapipe|unpkg\.com\/@mediapipe/;
const SRC = ['lib', 'components', 'app', 'hooks', 'contexts'].map((d) => path.join(FRONTEND, d)).filter((d) => fs.existsSync(d));
const code = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  if (e.isDirectory()) return e.name === '__checks__' || e.name === 'node_modules' ? [] : code(p);
  return /\.(ts|tsx|js|mjs)$/.test(e.name) ? [p] : [];
});
const remote = SRC.flatMap(code).filter((f) => FAR.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(FRONTEND, f));
ok('no source file loads MediaPipe from Google or a CDN', remote.length === 0, remote);

// The camera pipeline must pass both paths: LiveKit's defaults are jsdelivr (WASM) and Google (model).
const controller = fs.readFileSync(path.join(FRONTEND, 'lib/video/CameraEffectController.ts'), 'utf8');
ok('camera effects pass their own WASM folder and model to LiveKit', /tasksVisionFileSet:\s*TASKS_VISION_WASM/.test(controller) && /modelAssetPath:\s*segmenterModelFor/.test(controller));

const tracker = fs.readFileSync(path.join(FRONTEND, 'lib/video/faceTracker.ts'), 'utf8');
ok('auto-framing loads its face model and WASM from Cue', /forVisionTasks\(TASKS_VISION_WASM\)/.test(tracker) && /modelAssetPath:\s*FACE_DETECTOR/.test(tracker));

// next build used to copy @mediapipe/selfie_segmentation over public/mediapipe (CopyPlugin): nothing may write there.
const config = fs.readFileSync(path.join(FRONTEND, 'next.config.js'), 'utf8').replace(/\/\/.*$/gm, '');
ok('the build does not write into public/mediapipe', !/CopyPlugin|copy-webpack-plugin|public\/mediapipe/.test(config));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
