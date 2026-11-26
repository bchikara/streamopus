// Stream platform presets and their limits (components/tape/setups/platforms.ts).
//
//   run (from frontend/):  node --experimental-strip-types --no-warnings components/tape/setups/__checks__/platform-limits.check.mjs
//
// Asserts: Rumble, Trovo and DLive are offered with a name, key help and a
// limit; every platform but custom RTMP has a limit; Trovo and DLive start
// with a suggested (editable) URL, Rumble with none; today's outputs fit every
// platform; an output over a platform's bitrate or lines gets one warning line
// naming both, and custom RTMP never warns; the backend enum matches.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FIXED_URL, KEY_HELP, PLATFORMS, PLATFORM_LIMITS, PLATFORM_NAME, SUGGESTED_URL, limitText, limitWarning, outputOf, startUrl,
} from '../platforms.ts';

let n = 0;
let fail = 0;
const t = (name, ok, extra) => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

for (const p of ['rumble', 'trovo', 'dlive']) {
  t(`${p} is offered with a name and key help`, PLATFORMS.includes(p) && Boolean(PLATFORM_NAME[p]) && KEY_HELP[p].length > 20);
}
t('every platform but custom has a limit', PLATFORMS.filter((p) => p !== 'custom').every((p) => PLATFORM_LIMITS[p]) && !PLATFORM_LIMITS.custom);
t('Trovo and DLive start with a suggested, editable URL', startUrl('trovo').startsWith('rtmp://') && startUrl('dlive').startsWith('rtmp://') && !FIXED_URL.trovo && !FIXED_URL.dlive);
t('Rumble starts empty (its URL is per stream)', startUrl('rumble') === '' && !SUGGESTED_URL.rumble);
t('YouTube keeps its fixed URL', startUrl('youtube') === FIXED_URL.youtube);
t('suggested URLs are rtmp(s)', Object.values(SUGGESTED_URL).every((u) => /^rtmps?:\/\//.test(u)));

// Today's outputs: 720p/1080p landscape, 1080x1920 vertical, 1080x1080 square.
const outs = [outputOf('720p', 'landscape'), outputOf('1080p', 'landscape'), outputOf('1080p', 'portrait'), outputOf('720p', 'square')];
const noisy = PLATFORMS.flatMap((p) => outs.map((o) => [p, o, limitWarning(p, o)])).filter(([, , w]) => w);
t('nothing Cue sends today is over any platform', noisy.length === 0, noisy);
t('portrait counts as 1080 lines, not 1920', outputOf('1080p', 'portrait').height === 1920 && limitWarning('twitch', outputOf('1080p', 'portrait')) === null);

// Over the limit.
const hot = { width: 1920, height: 1080, kbps: 7000 };
const w = limitWarning('twitch', hot);
t('over Twitch bitrate: one line naming both numbers', typeof w === 'string' && w.includes('7,000 kbps') && w.includes('6,000 kbps'), w);
const big = { width: 3840, height: 2160, kbps: 12000 };
const both = limitWarning('trovo', big);
t('over lines and bitrate: both said in one line', typeof both === 'string' && both.includes('2160p') && both.includes('12,000 kbps') && both.includes(' and '), both);
t('YouTube takes 4K at 12 Mbps', limitWarning('youtube', big) === null);
t('custom RTMP never warns', limitWarning('custom', big) === null && limitText('custom') === null);
t('a limit reads as a sentence', limitText('dlive') === 'DLive takes up to 1080p at 6,000 kbps.', limitText('dlive'));

// The server accepts the same platforms.
const here = path.dirname(fileURLToPath(import.meta.url));
const model = fs.readFileSync(path.resolve(here, '../../../../../backend/src/models/Setup.ts'), 'utf8');
const server = [...(/PLATFORMS = \[([^\]]*)\]/.exec(model)?.[1] ?? '').matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
t('backend Setup PLATFORMS matches the editor', JSON.stringify(server) === JSON.stringify([...PLATFORMS]), server);

process.stdout.write(`\n${n - fail}/${n} passed\n`);
process.exit(fail ? 1 : 0);
