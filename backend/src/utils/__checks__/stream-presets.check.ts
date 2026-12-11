// Standalone check for stream presets per destination (utils/streamPresets.ts, stream-platform-presets).
//
//   run (from backend/):  npx tsx src/utils/__checks__/stream-presets.check.ts
//
// Every platform's Recommended settings sit inside its documented limits; the plan and Cue's encoder
// cut what they cannot do, with one plain line; destinations sharing a canvas share the lowest settings.

import { canvasEncodingFor, PLATFORM_SPECS, resolvePreset, settingsLine, EGRESS_LIMITS } from '../streamPresets';
import { canvasEncoding } from '../egressEncoding';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const FREE = { maxLines: 1080, maxFps: 30, planName: 'Free' } as const;
const PRO = { maxLines: 2160, maxFps: 60, planName: 'Pro' } as const;

for (const platform of ['youtube', 'twitch', 'facebook', 'linkedin', 'kick', 'x', 'custom', 'tiktok', 'instagram']) {
  const spec = PLATFORM_SPECS[platform];
  const r = resolvePreset({ platform, quality: '1080p', plan: PRO });
  const s = r.settings;
  check(s.videoKbps <= spec.maxKbps, `${platform}: bitrate within its limit`, s);
  check(Math.min(s.width, s.height) <= Math.min(spec.maxLines, EGRESS_LIMITS.maxLines), `${platform}: lines within limits`, s);
  check(s.keyframeSec >= 1 && s.keyframeSec <= 4, `${platform}: keyframe 1-4 s`, s);
  check(s.audioHz === 48000 && s.audioKbps >= 128 && s.audioKbps <= 160, `${platform}: AAC 128-160 kbps 48 kHz`, s);
  check(r.warnings.length === 0, `${platform}: Recommended has no warning`, r.warnings);
}

check(resolvePreset({ platform: 'tiktok' }).settings.canvas === 'portrait', 'TikTok Recommended is vertical');
check(resolvePreset({ platform: 'twitch', quality: '1080p' }).settings.videoKbps === 6000, 'Twitch 1080p at its 6,000 kbps ceiling');
check(resolvePreset({ platform: 'twitch', quality: '720p' }).settings.height === 720, 'Recommended follows the setup quality');
check(resolvePreset({ platform: 'x' }).settings.keyframeSec === 3, 'X keyframe every 3 s');

const v = resolvePreset({ platform: 'youtube', preset: 'vertical', plan: PRO });
check(v.settings.width === 1080 && v.settings.height === 1920 && v.warnings.length === 0, 'YouTube vertical 1080x1920, no warning', v);
const twv = resolvePreset({ platform: 'twitch', preset: 'vertical', plan: PRO });
check(twv.warnings.some((w) => w.kind === 'platform' && /bars/.test(w.message)), 'Twitch vertical says it shows with bars', twv.warnings);
const ttl = resolvePreset({ platform: 'tiktok', preset: '1080p', plan: PRO });
check(ttl.warnings.some((w) => /vertical/.test(w.message)), 'TikTok landscape warns it is vertical only', ttl.warnings);

const free60 = resolvePreset({ platform: 'youtube', preset: '1080p60', plan: FREE });
check(free60.settings.fps === 30, '60 fps on Free streams at 30', free60.settings);
check(free60.warnings.some((w) => w.kind === 'plan'), 'the plan says so', free60.warnings);
const pro60 = resolvePreset({ platform: 'youtube', preset: '1080p60', plan: PRO });
check(pro60.settings.fps === 30 && pro60.warnings.some((w) => w.kind === 'encoder') && !pro60.warnings.some((w) => w.kind === 'plan'), '60 fps on Pro: the encoder (not the plan) says 30', pro60.warnings);

const fb = resolvePreset({ platform: 'facebook', rtmpUrl: 'rtmp://live-api-s.facebook.com/rtmp/' });
check(fb.warnings.some((w) => /rtmps/.test(w.message)), 'Facebook over plain rtmp warns', fb.warnings);
check(!resolvePreset({ platform: 'facebook', rtmpUrl: 'rtmps://live-api-s.facebook.com:443/rtmp/' }).warnings.length, 'Facebook over rtmps: no warning');

const shared = canvasEncodingFor('landscape', [
  { platform: 'youtube', settings: resolvePreset({ platform: 'youtube', preset: '1080p' }).settings },
  { platform: 'twitch', settings: resolvePreset({ platform: 'twitch', preset: '720p' }).settings },
]);
check(shared.encoding.height === 720 && shared.encoding.width === 1280, 'a shared canvas takes the lowest lines', shared.encoding);
check(shared.encoding.videoBitrate === 4500 && shared.encoding.audioBitrate === 128, 'lowest bitrate and audio', shared.encoding);
check(shared.warnings.length === 1 && shared.warnings[0].index === 0 && /Shares one 16:9 stream/.test(shared.warnings[0].warning.message), 'the one that gets less is told', shared.warnings);

check(/^1920x1080 · 30 fps · 6,000 kbps · keyframe 2 s · AAC 128 kbps 48 kHz$/.test(settingsLine(resolvePreset({ platform: 'youtube' }).settings)), 'settings read as one line');

const enc = canvasEncoding('landscape', '1080p', shared.encoding);
check(enc.height === 720 && enc.keyFrameInterval === 2 && enc.audioFrequency === 48000, 'the egress takes the preset encoding', enc);
check(canvasEncoding('landscape', '1080p', { ...shared.encoding, framerate: 60 }).framerate === 30, 'never above the encoder limit');

process.stdout.write(`stream-presets: ${pass} passed, ${fail} failed\n`);
if (fail) process.exit(1);
