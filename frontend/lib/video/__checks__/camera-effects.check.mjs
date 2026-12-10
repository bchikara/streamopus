// Run: node --experimental-strip-types lib/video/__checks__/camera-effects.check.mjs
// Camera effects (lib/video/cameraEffects.ts): which pipeline a browser gets, the remembered choice,
// the low-power step and which camera picture the recorder takes.
import {
  BLUR_RADIUS, FRAME_BUDGET_MS, POWER_WINDOW_FRAMES, RECORD_ORIGINAL_KEY, clampToSupport, decideEffectSupport, effectFamily,
  nextPowerLevel, parseSavedEffect, pickRecordedCameraTrack, readRecordOriginal, toBackgroundEffect,
} from '../cameraEffects.ts';
import { segmenterModelFor } from '../modelAssets.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '—', JSON.stringify(got)); } };

const all = { mediaStreamTrackProcessor: true, mediaStreamTrackGenerator: true, offscreenCanvas: true, videoFrame: true, createImageBitmap: true, webgl2: true, webgl: true, canvasCaptureStream: true };
const chrome = decideEffectSupport(all);
ok('Chrome: insertable streams, green screen, no note', chrome.ai === 'modern' && chrome.chroma && chrome.note === null, chrome);
const safari = decideEffectSupport({ ...all, mediaStreamTrackProcessor: false, mediaStreamTrackGenerator: false });
ok('Safari / Firefox: canvas pipeline, nothing hidden', safari.ai === 'canvas' && safari.chroma && safari.note === null, safari);
const oldSafari = decideEffectSupport({ ...all, mediaStreamTrackProcessor: false, mediaStreamTrackGenerator: false, videoFrame: false });
ok('no VideoFrame: blur hidden, green screen kept, one line', oldSafari.ai === 'none' && oldSafari.chroma && typeof oldSafari.note === 'string', oldSafari);
const noGpu = decideEffectSupport({ ...all, webgl2: false, webgl: false });
ok('no WebGL: everything hidden with one line', noGpu.ai === 'none' && !noGpu.chroma && /works as normal/.test(noGpu.note ?? ''), noGpu);
const noCapture = decideEffectSupport({ ...all, mediaStreamTrackProcessor: false, canvasCaptureStream: false });
ok('no insertable streams and no captureStream: no blur', noCapture.ai === 'none' && !noCapture.chroma, noCapture);

ok('unsupported blur falls back to no effect', clampToSupport({ type: 'blur', radius: 10 }, noGpu).type === 'none');
ok('unsupported green screen falls back to no effect', clampToSupport({ type: 'chroma' }, noGpu).type === 'none');
ok('supported effect kept', clampToSupport({ type: 'virtual', imageUrl: '/b.jpg' }, safari).type === 'virtual');

ok('blur and image share a processor family', effectFamily({ type: 'blur' }) === 'ai' && effectFamily({ type: 'virtual', imageUrl: 'x' }) === 'ai');
ok('green screen is its own family', effectFamily({ type: 'chroma' }) === 'chroma' && effectFamily({ type: 'none' }) === 'none');

ok('old "medium" 16 snaps to strong', toBackgroundEffect({ type: 'blur', value: '16' }).radius === BLUR_RADIUS.strong);
ok('old "light" 8 snaps to light', toBackgroundEffect({ type: 'blur', value: '8' }).radius === BLUR_RADIUS.light);
ok('blur 0 is no effect', toBackgroundEffect({ type: 'blur', value: '0' }).type === 'none');
ok('image without a url is no effect', toBackgroundEffect({ type: 'background', value: null }).type === 'none');
ok('null is no effect', toBackgroundEffect(null).type === 'none');

ok('saved: damaged value dropped', parseSavedEffect('blur') === null && parseSavedEffect({ type: 'sparkles' }) === null);
ok('saved: blur kept at a preset', parseSavedEffect({ type: 'blur', value: '24' })?.value === String(BLUR_RADIUS.strong));
ok('saved: blob: upload url not kept', parseSavedEffect({ type: 'background', value: 'blob:https://x/1' }) === null);
ok('saved: image url kept', parseSavedEffect({ type: 'background', value: '/backgrounds/library.jpg' })?.value === '/backgrounds/library.jpg');
const chroma = parseSavedEffect({ type: 'chroma', chroma: { similarity: 0.3, smoothness: 9, keyColor: [0, 1, 0] } });
ok('saved: green screen keeps valid settings, drops bad ones', chroma?.chroma?.similarity === 0.3 && chroma?.chroma?.smoothness === undefined && chroma?.chroma?.keyColor?.[1] === 1, chroma);

const store = (v) => ({ getItem: (k) => (k === RECORD_ORIGINAL_KEY ? v : null) });
ok('record original: off by default', readRecordOriginal(store(null)) === false);
ok('record original: remembered on', readRecordOriginal(store('true')) === true);
ok('record original: blocked storage reads as off', readRecordOriginal({ getItem: () => { throw new Error('blocked'); } }) === false);
ok('record original: no storage reads as off', readRecordOriginal(null) === false);

const processed = { id: 'p', readyState: 'live' };
const original = { id: 'o', readyState: 'live' };
ok('recorder takes the processed picture by default', pickRecordedCameraTrack(processed, original, false) === processed);
ok('recorder takes the original when asked', pickRecordedCameraTrack(processed, original, true) === original);
ok('original ended: recorder keeps the processed one', pickRecordedCameraTrack(processed, { id: 'o', readyState: 'ended' }, true) === processed);
ok('no original known: processed one', pickRecordedCameraTrack(processed, null, true) === processed);

const fast = Array.from({ length: POWER_WINDOW_FRAMES }, () => FRAME_BUDGET_MS - 10);
const slow = Array.from({ length: POWER_WINDOW_FRAMES }, (_, i) => (i % 3 === 0 ? 10 : FRAME_BUDGET_MS + 15));
ok('fast frames stay full power', nextPowerLevel('full', fast) === 'full');
ok('dropping frames step down to low power', nextPowerLevel('full', slow) === 'low');
ok('too few samples: no judgement', nextPowerLevel('full', slow.slice(0, 10)) === 'full');
ok('low power never steps back up mid-call', nextPowerLevel('low', fast) === 'low');
ok('low power uses the smaller landscape model', /landscape/.test(segmenterModelFor('low')) && !/landscape/.test(segmenterModelFor('full')));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
