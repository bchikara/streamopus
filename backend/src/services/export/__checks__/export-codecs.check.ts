// Pure check of the export's codec and quality rules (../codecs.ts, ../exportOptions.ts encodingOf):
// which kinds may have a codec, what is stored, the file each codec makes, and the encoder arguments.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-codecs.check.ts

import { audioCodecArgs, codecsIn, containerArgs, containerOf, encoderFor, isProCodec, mimeOf, pixFmtOf, PROBE_NAME, subtitleCodecOf, videoCodecArgs } from '../codecs';
import { proCodecGateFor } from '../proCodecLimits';
import { PLANS } from '../../../config/plans';
import { exportOptions, optionsKey } from '../exportOptions';
import { ENCODER, chunkArgs } from '../planChunks';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; return; }
  fail++;
  process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`);
}

const opts = (body: Record<string, unknown>, kind: Parameters<typeof exportOptions>[1] = 'video') => exportOptions(body, kind, 60, 30);

// What is stored.
check(JSON.stringify(opts({})) === '{}', 'no codec asked: nothing stored (H.264, standard, as before)');
check(JSON.stringify(opts({ codec: 'h264', quality: 'standard' })) === '{}', 'the defaults asked for are not stored');
check(JSON.stringify(opts({ codec: 'hevc' })) === '{"codec":"hevc"}', 'HEVC stored');
check(JSON.stringify(opts({ codec: 'prores', quality: 'high' })) === '{"codec":"prores","quality":"high"}', 'ProRes HQ stored');
check(JSON.stringify(opts({ codec: 'vp9', quality: 'small' })) === '{"codec":"vp9","quality":"small"}', 'WebM smaller stored');
check(JSON.stringify(opts({ quality: 'high' })) === '{"quality":"high"}', 'H.264 high stored as quality only');

// What is refused.
check(typeof opts({ codec: 'av1' }) === 'string', 'an unknown codec is refused');
check(typeof opts({ quality: 'best' }) === 'string', 'an unknown quality is refused');
check(typeof opts({ codec: 'prores' }, 'gif') === 'string', 'ProRes for a GIF is refused');
check(typeof opts({ codec: 'vp9' }, 'still') === 'string', 'WebM for a still is refused');
check(typeof opts({ codec: 'hevc' }, 'audio') === 'string', 'HEVC for audio is refused');
check(typeof opts({ quality: 'small' }, 'tracks') === 'string', 'a quality for separate tracks is refused');
check(JSON.stringify(exportOptions({ codec: 'h264' }, 'gif', 10, 30)) === '{"fps":15,"gifWidth":480}', 'H.264 named on a GIF is harmless');

// DNxHR and the editing codecs on separate tracks (rec-pro-codecs).
check(JSON.stringify(opts({ codec: 'dnxhr', quality: 'high' })) === '{"codec":"dnxhr","quality":"high"}', 'DNxHR HQX stored');
check(JSON.stringify(opts({ codec: 'prores' }, 'tracks')) === '{"codec":"prores"}', 'ProRes separate tracks stored');
check(JSON.stringify(opts({ codec: 'dnxhr', quality: 'small' }, 'tracks')) === '{"codec":"dnxhr","quality":"small"}', 'DNxHR SQ separate tracks stored');
check(typeof opts({ codec: 'hevc' }, 'tracks') === 'string' && typeof opts({ codec: 'vp9' }, 'tracks') === 'string', 'HEVC and WebM separate tracks refused');
check(typeof opts({ codec: 'dnxhr' }, 'audio') === 'string' && typeof opts({ codec: 'dnxhr' }, 'gif') === 'string', 'DNxHR for audio or a GIF refused');
check(isProCodec('prores') && isProCodec('dnxhr') && !isProCodec('h264') && !isProCodec(undefined), 'the editing codecs');
const dnx = (q: 'standard' | 'high' | 'small') => { const a = videoCodecArgs(encoderFor('dnxhr', q), 30); return `${a[a.indexOf('-profile:v') + 1]} ${a[a.indexOf('-pix_fmt') + 1]}`; };
check(dnx('small') === 'dnxhr_sq yuv422p' && dnx('standard') === 'dnxhr_hq yuv422p' && dnx('high') === 'dnxhr_hqx yuv422p10le', 'DNxHR quality is SQ / HQ / HQX (10-bit)');
check(containerOf('dnxhr') === 'mov' && mimeOf('dnxhr') === 'video/quicktime' && audioCodecArgs('dnxhr').includes('pcm_s16le') && PROBE_NAME.dnxhr === 'dnxhd', 'DNxHR: MOV with PCM sound');
check(codecsIn(' V....D dnxhd  VC3/DNxHD\n').includes('dnxhr'), 'DNxHR needs the dnxhd encoder');
const free = proCodecGateFor(PLANS.free, true);
const creator = proCodecGateFor(PLANS.creator, true);
check(!free.allowed && free.locked.join() === 'prores,dnxhr' && /Pro plan/.test(free.why ?? '') && !creator.allowed, 'Free and Creator: the editing codecs are locked, with the plan that has them', free);
check(proCodecGateFor(PLANS.pro, true).allowed && proCodecGateFor(PLANS.business, true).allowed, 'Pro and Business have them');
check(proCodecGateFor(PLANS.free, false).allowed, 'not enforced: nothing locked');

// Captions with every codec (a track inside the file, files next to it).
const cues = [{ start: 0, end: 1, text: 'Hi' }];
for (const codec of ['h264', 'hevc', 'prores', 'vp9']) {
  const o = opts({ codec, subtitles: { cues, sidecar: true, track: true } });
  check(typeof o !== 'string' && o.subtitles?.track === true, `captions track allowed with ${codec}`);
}
// 4K and 60 fps rules are untouched by the codec.
check(typeof exportOptions({ codec: 'prores', fps: 60 }, 'video', 60, 30) === 'string', '60 fps still needs a fast source with ProRes');

// Two exports differing only in codec or quality are different exports.
const keyOf = (b: Record<string, unknown>) => { const o = opts(b); return typeof o === 'string' ? o : optionsKey(o); };
check(new Set([keyOf({}), keyOf({ codec: 'hevc' }), keyOf({ codec: 'vp9' }), keyOf({ quality: 'high' }), keyOf({ codec: 'hevc', quality: 'high' })]).size === 5, 'codec and quality are part of the export key');
check(keyOf({}) === optionsKey({}), 'the default key is unchanged');

// Files.
check(containerOf('h264') === 'mp4' && containerOf('hevc') === 'mp4' && containerOf('prores') === 'mov' && containerOf('vp9') === 'webm', 'containers per codec');
check(mimeOf('h264') === 'video/mp4' && mimeOf('prores') === 'video/quicktime' && mimeOf('vp9') === 'video/webm', 'MIME per codec');
check(subtitleCodecOf('vp9') === 'webvtt' && subtitleCodecOf('prores') === 'mov_text' && subtitleCodecOf('hevc') === 'mov_text', 'subtitle format per container');
check(pixFmtOf('prores') === 'yuv422p10le' && pixFmtOf('vp9') === 'yuv420p', 'pixel formats');
check(JSON.stringify(audioCodecArgs('h264')) === '["-c:a","copy"]' && audioCodecArgs('vp9').includes('libopus') && audioCodecArgs('prores').includes('pcm_s16le'), 'sound per codec');
check(containerArgs('webm').join(' ') === '-f webm' && containerArgs('mov', true).includes('+faststart'), 'container arguments');

// Encoders.
check(JSON.stringify(encoderFor()) === JSON.stringify(ENCODER), 'H.264 standard is exactly the old encoder');
const h265 = videoCodecArgs(encoderFor('hevc'), 30);
check(h265.includes('libx265') && h265[h265.indexOf('-tag:v') + 1] === 'hvc1', 'HEVC is tagged hvc1 for Apple players');
const pro = (q: 'standard' | 'high' | 'small') => { const a = videoCodecArgs(encoderFor('prores', q), 30); return a[a.indexOf('-profile:v') + 1]; };
check(pro('small') === '1' && pro('standard') === '2' && pro('high') === '3', 'ProRes quality is LT / 422 / HQ');
const crf = (c: 'h264' | 'hevc' | 'vp9', q: 'standard' | 'high' | 'small') => encoderFor(c, q).crf;
for (const c of ['h264', 'hevc', 'vp9'] as const) check(crf(c, 'high') < crf(c, 'standard') && crf(c, 'standard') < crf(c, 'small'), `${c}: high < standard < smaller CRF`);
check(videoCodecArgs(encoderFor('vp9'), 25).join(' ').includes('-b:v 0') && videoCodecArgs(encoderFor('vp9'), 25).includes('50'), 'VP9 in constant quality, keyframe every two seconds');

// A chunk is written in the finished file's container.
const chunk = { index: 0, startFrame: 0, frames: 30, pieces: [{ frames: 30, srcStart: 0, offset: 0, tiles: [{ trackId: 't', kind: 'camera' as const, x: 0, y: 0, w: 320, h: 240 }] }] };
const argsFor = (codec?: 'hevc' | 'prores' | 'vp9') => chunkArgs(chunk as Parameters<typeof chunkArgs>[0], { w: 320, h: 240 }, () => 'in.mp4', 'out', codec ? encoderFor(codec) : undefined);
const fmt = (a: string[]) => a[a.lastIndexOf('-f') + 1];
check(fmt(argsFor()) === 'mp4' && argsFor().includes('libx264'), 'H.264 chunk: MP4');
check(fmt(argsFor('prores')) === 'mov' && argsFor('prores').join(' ').includes('format=yuv422p10le[v]'), 'ProRes chunk: MOV, 10-bit 4:2:2');
check(fmt(argsFor('vp9')) === 'webm' && !argsFor('vp9').includes('-video_track_timescale'), 'VP9 chunk: WebM');

// Which codecs a local ffmpeg can make.
const listing = ' V....D libx264  H.264\n V....D libx265  HEVC\n VFS... prores_ks  ProRes\n V....D libvpx-vp9  VP9\n';
check(JSON.stringify(codecsIn(listing)) === '["h264","hevc","prores"]', 'VP9 needs Opus too', codecsIn(listing));
check(codecsIn(`${listing} A....D libopus  Opus\n`).length === 4, 'all four with Opus');

process.stdout.write(`${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
