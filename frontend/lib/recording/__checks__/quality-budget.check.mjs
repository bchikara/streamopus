// Run: node --experimental-strip-types lib/recording/__checks__/quality-budget.check.mjs
//
// Recording quality budget (lib/recording/qualityBudget.ts): bitrate presets per size and rate,
// the codec choice, "about N MB per 10 minutes", the 60 fps and plan gates, the storage and upload
// warnings, and when the recorder steps down mid-take (and when it must not).
import {
  allowedSetting, audioBitrate, budgetFor, bytesPerMinute, capsOf, codecOfMime, constraintsFor, fps60Fits, formatSize,
  pickVideoMime, planBlocksFps, planBlocksQuality, pushBacklog, recordedSetting, recorderBehind, sizeLine, stepDown,
  stepDownLine, uploadFallingBehind, videoBitrate,
} from '../qualityBudget.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '—', JSON.stringify(got)); } };

// Bitrates: 30 fps unchanged from before, 60 fps 1.5x, VP8/H.264 1.4x.
ok('1080p30 VP9 is 5 Mbps (unchanged)', videoBitrate({ quality: '1080p', fps: 30 }) === 5_000_000, videoBitrate({ quality: '1080p', fps: 30 }));
ok('4K30 VP9 is 20 Mbps (unchanged)', videoBitrate({ quality: '4k', fps: 30 }) === 20_000_000);
ok('4K60 VP9 is 30 Mbps', videoBitrate({ quality: '4k', fps: 60 }) === 30_000_000, videoBitrate({ quality: '4k', fps: 60 }));
ok('1080p60 VP9 is 7.5 Mbps', videoBitrate({ quality: '1080p', fps: 60 }) === 7_500_000);
ok('1080p30 H.264 (Safari) is 7 Mbps', videoBitrate({ quality: '1080p', fps: 30 }, 'h264') === 7_000_000);
ok('every 60 fps preset is above its 30', ['480p', '720p', '1080p', '4k'].every((q) => videoBitrate({ quality: q, fps: 60 }) > videoBitrate({ quality: q, fps: 30 })));
ok('bigger picture never gets fewer bits', ['480p', '720p', '1080p', '4k'].every((q, i, a) => i === 0 || videoBitrate({ quality: q, fps: 30 }) > videoBitrate({ quality: a[i - 1], fps: 30 })));

// Codec choice: VP9 first, Safari falls to MP4.
ok('Chrome picks VP9', pickVideoMime(() => true) === 'video/webm;codecs=vp9,opus');
ok('Safari picks MP4', pickVideoMime((t) => t === 'video/mp4') === 'video/mp4');
ok('no VP9: VP8', pickVideoMime((t) => !t.includes('vp9')) === 'video/webm;codecs=vp8,opus');
ok('codec of mime', codecOfMime('video/webm;codecs=vp9,opus') === 'vp9' && codecOfMime('video/mp4') === 'h264' && codecOfMime('video/webm') === 'vp8');

// Sizes.
const perMin1080 = bytesPerMinute({ quality: '1080p', fps: 30 }, audioBitrate('high'));
ok('1080p30 + 192k audio: about 390 MB per 10 minutes', sizeLine(perMin1080) === 'about 390 MB per 10 minutes', sizeLine(perMin1080));
const perMin4k60 = bytesPerMinute({ quality: '4k', fps: 60 }, audioBitrate('high'));
ok('4K60: about 2.3 GB per 10 minutes', sizeLine(perMin4k60) === 'about 2.3 GB per 10 minutes', sizeLine(perMin4k60));
ok('formatSize small', formatSize(42e6) === '42 MB' && formatSize(456e6) === '460 MB', [formatSize(42e6), formatSize(456e6)]);
ok('unknown audio choice reads as 192k', audioBitrate('nonsense') === 192_000);

// What is really recorded follows the camera.
ok('60 fps chosen, camera gives 30: records 30', recordedSetting({ quality: '1080p', fps: 60 }, { width: 1920, height: 1080, frameRate: 30 }).fps === 30);
ok('1080p chosen on a 720p webcam: 720p bits', recordedSetting({ quality: '1080p', fps: 30 }, { width: 1280, height: 720, frameRate: 30 }).quality === '720p');
ok('camera bigger than chosen: stays at the choice', recordedSetting({ quality: '1080p', fps: 30 }, { width: 3840, height: 2160 }).quality === '1080p');
ok('no settings: the choice', JSON.stringify(recordedSetting({ quality: '4k', fps: 60 }, null)) === JSON.stringify({ quality: '4k', fps: 60 }));
ok('59.94 fps camera counts as 60', recordedSetting({ quality: '1080p', fps: 60 }, { width: 1920, height: 1080, frameRate: 59.94 }).fps === 60);

// 60 fps gate: getCapabilities frameRate.max >= 50, unknown = closed.
ok('camera max 60: open', fps60Fits({ maxFps: 60 }));
ok('camera max 50: open', fps60Fits({ maxFps: 50 }));
ok('camera max 30: closed', !fps60Fits({ maxFps: 30 }));
ok('no report: closed', !fps60Fits({ maxFps: null }) && !fps60Fits(null));

// Plan gate (backend config/plans.ts), only when enforced.
const plans = [
  { name: 'Free', price: 0, maxQuality: '1080p', maxFps: 30 },
  { name: 'Creator', price: 29, maxQuality: '4k', maxFps: 30 },
  { name: 'Pro', price: 59, maxQuality: '4k', maxFps: 60 },
];
const freeOn = capsOf(plans[0], true);
const freeOff = capsOf(plans[0], false);
ok('free, enforced: 4K says Creator and up', planBlocksQuality('4k', freeOn, plans) === 'On the Creator plan and up', planBlocksQuality('4k', freeOn, plans));
ok('free, enforced: 60 fps says Pro and up', planBlocksFps(60, freeOn, plans) === 'On the Pro plan and up');
ok('free, enforced: 1080p and 30 fps open', planBlocksQuality('1080p', freeOn, plans) === null && planBlocksFps(30, freeOn, plans) === null);
ok('free, not enforced (dev): nothing refused', planBlocksQuality('4k', freeOff, plans) === null && planBlocksFps(60, freeOff, plans) === null);
ok('plan without caps (old server): nothing refused', capsOf({ name: 'Free', price: 0 }, true) === null);
ok('creator: 4K open, 60 closed', planBlocksQuality('4k', capsOf(plans[1], true), plans) === null && planBlocksFps(60, capsOf(plans[1], true), plans) !== null);
ok('saved 4K60 on free (enforced) falls back to 1080p30', JSON.stringify(allowedSetting({ quality: '4k', fps: 60 }, null, freeOn)) === JSON.stringify({ quality: '1080p', fps: 30 }));
ok('saved 60 on a 30 fps camera falls back to 30', allowedSetting({ quality: '1080p', fps: 60 }, { top: '1080p', maxFps: 30 }, null).fps === 30);
ok('saved 4K on a 1080p camera falls back', allowedSetting({ quality: '4k', fps: 30 }, { top: '1080p', maxFps: 30 }, null).quality === '1080p');

// Before the take: storage and upload warnings.
const roomy = budgetFor({ setting: { quality: '1080p', fps: 30 }, audioBps: 192_000, freeBytes: 50e9, uploadBytesPerSec: 5e6 });
ok('plenty of room and a fast upload: no warnings', roomy.warnings.length === 0 && roomy.perTen === 'about 390 MB per 10 minutes', roomy);
const tight = budgetFor({ setting: { quality: '4k', fps: 60 }, audioBps: 192_000, freeBytes: 2e9 });
ok('2 GB free at 4K60: says about 8 minutes', tight.warnings.length === 1 && tight.warnings[0].includes('about 8 minutes'), tight.warnings);
const slow = budgetFor({ setting: { quality: '4k', fps: 60 }, audioBps: 192_000, uploadBytesPerSec: 1.5e6 });
ok('12 Mbps upload vs 30 Mbps recording: upload warning', slow.warnings.length === 1 && slow.warnings[0].includes('about 12 Mbps') && slow.warnings[0].includes('about 30 Mbps'), slow.warnings);
ok('unknown storage and upload: no warnings', budgetFor({ setting: { quality: '4k', fps: 60 }, audioBps: 192_000 }).warnings.length === 0);

// During the take: step-down only after three bad readings in a row.
const series = (bad) => bad.map((b, i) => ({ at: i * 2000, frames: i * 120, dropped: bad.slice(0, i + 1).filter(Boolean).length * 60, chunkGapMs: 2000 }));
ok('healthy: no step-down', !recorderBehind(series([false, false, false, false, false])));
ok('one hiccup: no step-down', !recorderBehind(series([false, true, false, false, false])));
ok('three dropping readings in a row: step down', recorderBehind(series([false, true, true, true])));
ok('two bad then recovered: no step-down', !recorderBehind(series([false, true, true, false])));
const late = [0, 1, 2, 3].map((i) => ({ at: i * 4000, chunkGapMs: i === 0 ? null : 4000 }));
ok('chunks arriving twice as late, three times: step down', recorderBehind(late));
ok('no frame stats and on-time chunks: fine', !recorderBehind([0, 1, 2, 3].map((i) => ({ at: i * 2000, chunkGapMs: 2100 }))));
ok('4K60 steps to 4K30 first', JSON.stringify(stepDown({ quality: '4k', fps: 60 })) === JSON.stringify({ quality: '4k', fps: 30 }));
ok('4K30 steps to 1080p30', JSON.stringify(stepDown({ quality: '4k', fps: 30 })) === JSON.stringify({ quality: '1080p', fps: 30 }));
ok('720p30 is the floor', stepDown({ quality: '720p', fps: 30 }) === null);
ok('plain sentence', stepDownLine({ quality: '4k', fps: 60 }, { quality: '4k', fps: 30 }) === 'Your computer could not keep up with 4K at 60 fps, so the rest of this take records at 4K at 30 fps. Nothing recorded so far is lost.');
ok('constraints for 1080p60', JSON.stringify(constraintsFor({ quality: '1080p', fps: 60 })) === JSON.stringify({ width: 1920, height: 1080, frameRate: 60 }));

// During the take: the upload pile.
let pile = [];
for (let s = 0; s <= 40; s += 5) pile = pushBacklog(pile, { at: s * 1000, bytes: 15e6 + s * 0.5e6 });
ok('pile growing for 40 s past 20 MB: behind', uploadFallingBehind(pile), pile.at(-1));
let steady = [];
for (let s = 0; s <= 40; s += 5) steady = pushBacklog(steady, { at: s * 1000, bytes: 3e6 });
ok('small steady pile: keeping up', !uploadFallingBehind(steady));
let shrinking = [];
for (let s = 0; s <= 40; s += 5) shrinking = pushBacklog(shrinking, { at: s * 1000, bytes: s === 20 ? 10e6 : 30e6 + s * 1e6 });
ok('pile that shrank on the way: not behind', !uploadFallingBehind(shrinking));
let old = [{ at: 0, bytes: 1 }];
old = pushBacklog(old, { at: 120_000, bytes: 2 });
ok('readings older than a minute are dropped', old.length === 1);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
