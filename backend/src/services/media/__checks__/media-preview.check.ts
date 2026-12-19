// Standalone check for how an added file is read and whether the browser gets a copy
// (services/media/probe.ts parseProbe, services/media/preview.ts previewPlan, proxy.ts args).
//
//   run (from backend/):  npx tsx src/services/media/__checks__/media-preview.check.ts
//
// Asserts: pictures, text and cover art are not recordings; a phone's rotation
// gives upright sizes; WebM is told from other Matroska; H.264/AAC MP4 plays as
// it is; HEVC, AVI, MKV, FLAC wait for a copy; heavy files get a copy without
// holding editing up; an index at the end is fixed by a lossless rewrite.

import { parseProbe, type MediaProbe } from '../probe';
import { previewPlan } from '../preview';
import { proxyArgs } from '../proxy';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const MP4 = 'mov,mp4,m4a,3gp,3g2,mj2';
const v = (codec: string, w: number, h: number, extra: Record<string, unknown> = {}) => ({ codec_type: 'video', codec_name: codec, width: w, height: h, pix_fmt: 'yuv420p', avg_frame_rate: '30000/1001', ...extra });
const a = (codec: string) => ({ codec_type: 'audio', codec_name: codec, sample_rate: '48000', channels: 2 });
const fmt = (name: string, duration = '12.5', brand?: string) => ({ format_name: name, duration, bit_rate: '4000000', ...(brand ? { tags: { major_brand: brand } } : {}) });

// What is and is not a recording.
check(parseProbe({ format: fmt('png_pipe'), streams: [v('png', 800, 600)] }) === null, 'a picture is not a recording');
check(parseProbe({ format: fmt('tty'), streams: [v('ansi', 640, 400)] }) === null, 'a text file is not a recording');
check(parseProbe({ format: fmt('srt'), streams: [{ codec_type: 'subtitle', codec_name: 'subrip' }] }) === null, 'subtitles alone are not a recording');
const mp3 = parseProbe({ format: fmt('mp3', '61.2'), streams: [a('mp3'), v('mjpeg', 500, 500, { disposition: { attached_pic: 1 } })] });
check(mp3?.kind === 'audio' && mp3.mimeType === 'audio/mpeg' && !mp3.hasVideo, 'an MP3 with cover art is audio', mp3);

// Sizes as shown.
const phone = parseProbe({ format: fmt(MP4, '8', 'qt  '), streams: [v('hevc', 1920, 1080, { side_data_list: [{ rotation: -90 }] }), a('aac')] });
check(phone?.rotation === 90 && phone.width === 1080 && phone.height === 1920 && phone.mimeType === 'video/quicktime', 'phone portrait: turned 90, shown 1080x1920', phone);
const old = parseProbe({ format: fmt(MP4), streams: [v('h264', 1280, 720, { tags: { rotate: '180' } })] });
check(old?.rotation === 180 && old.width === 1280, 'old rotate tag');
check(parseProbe({ format: fmt(MP4), streams: [v('h264', 1280, 720)] })?.fps === 29.97, 'fps from avg_frame_rate');

// WebM or other Matroska.
check(parseProbe({ format: fmt('matroska,webm'), streams: [v('vp9', 1280, 720), a('opus')] })?.mimeType === 'video/webm', 'VP9/Opus is WebM');
check(parseProbe({ format: fmt('matroska,webm'), streams: [v('h264', 1280, 720), a('aac')] })?.mimeType === 'video/x-matroska', 'H.264/AAC in Matroska is MKV');
check(parseProbe({ format: fmt('matroska,webm', ''), streams: [a('opus')] })?.duration === 0, 'no length when the file does not say');

const probe = (p: Partial<MediaProbe>): MediaProbe => ({ kind: 'video', container: MP4, mimeType: 'video/mp4', duration: 60, bitrate: 4e6, hasVideo: true, hasAudio: true, rotation: 0, videoCodec: 'h264', audioCodec: 'aac', pixFmt: 'yuv420p', width: 1920, height: 1080, fps: 30, ...p });
const plan = (p: Partial<MediaProbe>, extra: { indexFirst?: boolean; keyframeGapSec?: number } = { indexFirst: true, keyframeGapSec: 1 }) => previewPlan({ probe: probe(p), ...extra });

// Plays as it is.
check(!plan({}).proxy, 'H.264/AAC 1080p MP4, index first, 1 s keyframes: no copy');
check(!plan({ rotation: 90, width: 1080, height: 1920 }).proxy, 'phone H.264 portrait: browsers turn it, no copy');
check(!plan({ container: 'matroska,webm', mimeType: 'video/webm', videoCodec: 'vp9', audioCodec: 'opus' }, { keyframeGapSec: 1 }).proxy, 'VP9/Opus WebM with an index: no copy');

// Does not play everywhere: editing waits for the copy.
for (const [name, p] of [
  ['HEVC', { videoCodec: 'hevc' }],
  ['ProRes', { videoCodec: 'prores', pixFmt: 'yuv422p10le' }],
  ['10-bit H.264', { pixFmt: 'yuv420p10le' }],
  ['AVI', { container: 'avi', mimeType: 'video/x-msvideo', videoCodec: 'mpeg4', audioCodec: 'mp3' }],
  ['MKV', { container: 'matroska,webm', mimeType: 'video/x-matroska' }],
  ['PCM in MOV', { audioCodec: 'pcm_s16le' }],
] as Array<[string, Partial<MediaProbe>]>) {
  const r = plan(p);
  check(r.proxy && r.blocking, `${name}: copy, editing waits`, r);
}

// Plays but heavy: a copy that does not hold editing up.
for (const [name, p, extra] of [
  ['4K', { width: 3840, height: 2160 }, undefined],
  ['portrait 4K', { width: 2160, height: 3840 }, undefined],
  ['120 fps', { fps: 120 }, undefined],
  ['40 Mbps', { bitrate: 40e6 }, undefined],
  ['keyframes 5 s apart', {}, { indexFirst: true, keyframeGapSec: 5 }],
  ['WebM without an index', { container: 'matroska,webm', mimeType: 'video/webm', videoCodec: 'vp8', audioCodec: 'opus', duration: 0 }, { keyframeGapSec: 1 }],
] as Array<[string, Partial<MediaProbe>, { indexFirst?: boolean; keyframeGapSec?: number } | undefined]>) {
  const r = plan(p, extra);
  check(r.proxy && !r.blocking && !r.remux, `${name}: copy, editable at once`, r);
}
const late = plan({}, { indexFirst: false, keyframeGapSec: 1 });
check(late.proxy && !late.blocking && late.remux === true, 'index at the end only: lossless rewrite', late);

// Audio.
const audio = (p: Partial<MediaProbe>, indexFirst?: boolean) => previewPlan({ probe: probe({ kind: 'audio', hasVideo: false, videoCodec: undefined, width: undefined, height: undefined, ...p }), indexFirst });
check(!audio({ container: 'mp3', mimeType: 'audio/mpeg', audioCodec: 'mp3' }).proxy, 'MP3 plays');
check(!audio({ container: 'wav', mimeType: 'audio/wav', audioCodec: 'pcm_s16le' }).proxy, 'WAV plays');
check(!audio({ mimeType: 'audio/mp4' }, true).proxy, 'M4A plays');
check(audio({ mimeType: 'audio/mp4' }, false).remux === true, 'M4A with its index at the end: rewrite');
for (const [name, p] of [
  ['FLAC', { container: 'flac', mimeType: 'audio/flac', audioCodec: 'flac' }],
  ['ADTS AAC', { container: 'aac', mimeType: 'audio/aac', audioCodec: 'aac' }],
  ['Ogg Vorbis', { container: 'ogg', mimeType: 'audio/ogg', audioCodec: 'vorbis' }],
  ['ALAC', { audioCodec: 'alac', mimeType: 'audio/mp4' }],
] as Array<[string, Partial<MediaProbe>]>) check(audio(p).proxy && audio(p).blocking, `${name}: copy, editing waits`);

// The copy itself.
const args = proxyArgs('in', 'out.mp4', probe({ fps: 120 })).join(' ');
check(args.includes('libx264') && args.includes('+faststart') && args.includes('n_forced*1') && args.includes('fps=60') && args.includes('0:a:0?'), 'video copy: H.264, index first, keyframe each second, 60 fps cap, sound if any', args);
check(!/-noautorotate/.test(args) && args.includes('rotate=0'), 'video copy: picture turned upright by ffmpeg, no rotation left');
check(proxyArgs('in', 'out.m4a', probe({ kind: 'audio' })).join(' ').includes('-c:a aac'), 'audio copy: AAC');
const remux = proxyArgs('in', 'out.mp4', probe({}), true).join(' ');
check(remux.includes('-c copy') && remux.includes('+faststart'), 'rewrite: streams copied, index first', remux);
check(proxyArgs('in', 'out.m4a', probe({ kind: 'audio' }), true).filter((x) => x === '-map').length === 1, 'audio rewrite maps one stream');

process.stdout.write(`${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
