// Keep music out of recordings and clips (utils/musicFilter.ts, services/musicFilter.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/music-filter.check.ts
//
// Pure rules (the switch's default, the egress layout, computer sound in scenes, the warning and the
// publish reminder, muted stretches) and, with real ffmpeg: the mute filter silences exactly the
// stretch, and a silent music stream is recognised (and one with music is not).

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  COPYRIGHT_REMINDER, MIXED_WARNING, PROGRAM_LAYOUT, PROGRAM_LAYOUT_NO_MUSIC, PROGRAM_WARNING, cleanSoundMutes, musicIsSilent, musicKeptOut,
  musicRisk, muteFilter, programLayout, scenesPlayComputerSound,
} from '../musicFilter';

let failed = 0;
const t = (name: string, ok: boolean, got?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok || got === undefined ? '' : `  got ${JSON.stringify(got)}`}\n`);
};

// The switch.
t('default on for Twitch', musicKeptOut({ destinations: [{ platform: 'twitch' }] }));
t('default on for YouTube among others', musicKeptOut({ destinations: [{ platform: 'custom' }, { platform: 'youtube' }] }));
t('default off for other destinations and none', !musicKeptOut({ destinations: [{ platform: 'facebook' }] }) && !musicKeptOut({ destinations: [] }) && !musicKeptOut(null));
t('the creator\'s choice wins both ways', !musicKeptOut({ musicOut: false, destinations: [{ platform: 'twitch' }] }) && musicKeptOut({ musicOut: true, destinations: [] }));
t('egress layout follows the switch', programLayout(true) === PROGRAM_LAYOUT_NO_MUSIC && programLayout(false) === PROGRAM_LAYOUT && PROGRAM_LAYOUT === 'stage');

// Computer sound in the show.
t('a desktop sound layer is computer sound', scenesPlayComputerSound([{ layers: [{ type: 'camera' }, { type: 'desktop', props: {} }] }]));
t('a window with its sound is computer sound', scenesPlayComputerSound([{ layers: [{ type: 'display', props: { audio: true } }] }]));
t('muted, hidden or soundless layers are not', !scenesPlayComputerSound([{ layers: [{ type: 'desktop', muted: true }, { type: 'desktop', visible: false }, { type: 'display', props: {} }] }]));
t('bad scenes read as none', !scenesPlayComputerSound(null) && !scenesPlayComputerSound([{ layers: 'x' }]));

// What a take may hold.
const clean = musicRisk({ musicOut: true, computerSound: false, sources: ['camera', 'mic', 'music', 'program'] });
t('music on its own track with the switch on: no warning, no reminder', clean.musicTrack && !clean.programMusic && clean.warning === null && !clean.remind, clean);
const kept = musicRisk({ musicOut: false, sources: ['camera', 'mic', 'music', 'program'] });
t('switch off: the finished show holds the music, reminder on', kept.programMusic && kept.warning === PROGRAM_WARNING && kept.remind, kept);
const noProgram = musicRisk({ musicOut: false, sources: ['camera', 'mic', 'music'] });
t('switch off without a finished show: voices are clean, no reminder', !noProgram.programMusic && !noProgram.remind, noProgram);
const screen = musicRisk({ musicOut: true, sources: ['camera', 'mic', 'screen', 'system-audio'] });
t('screen sound: warning that music may be included, reminder on', screen.mixed && screen.warning === MIXED_WARNING && screen.remind, screen);
const desktop = musicRisk({ musicOut: true, computerSound: true, sources: ['camera', 'program'] });
t('computer sound in the finished show: warning', desktop.mixed && desktop.remind);
t('the reminder says it is not a check', /does not check/i.test(COPYRIGHT_REMINDER));

// Muted stretches.
const m = cleanSoundMutes([{ startSec: 10, endSec: 20 }, { startSec: 5, endSec: 12 }, { startSec: 50, endSec: 70 }], 60);
t('stretches merge, sort and clamp to the take', JSON.stringify(m) === JSON.stringify([{ startSec: 5, endSec: 20 }, { startSec: 50, endSec: 60 }]), m);
t('refuses a stretch that ends before it starts', typeof cleanSoundMutes([{ startSec: 5, endSec: 5 }], 60) === 'string');
t('refuses junk and too many', typeof cleanSoundMutes('x', 60) === 'string' && typeof cleanSoundMutes(Array.from({ length: 51 }, (_, i) => ({ startSec: i, endSec: i + 0.5 })), 100) === 'string');
t('filter names each stretch', muteFilter([{ startSec: 1, endSec: 2 }]) === "volume=enable='between(t,1.000,2.000)':volume=0" && muteFilter([]) === 'anull');
t('silence threshold', musicIsSilent(null) && musicIsSilent(-Infinity) && musicIsSilent(-80) && !musicIsSilent(-20));

async function withFfmpeg(): Promise<void> {
  process.env.JWT_SECRET ||= 'check-only'; process.env.JWT_REFRESH_SECRET ||= 'check-only'; process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/never' /* never backend/.env's dev database; port 1 refuses any stray connect */;
  const { maxVolumeDb, musicStreamIsSilent } = await import('../../services/musicFilter');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-music-check-'));
  const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args]);
  try {
    const tone = path.join(dir, 'tone.mp3');
    ff(['-f', 'lavfi', '-i', 'sine=frequency=880:duration=6', '-c:a', 'libmp3lame', '-b:a', '128k', tone]);
    const silent = path.join(dir, 'silent.webm');
    ff(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '4', '-c:a', 'libopus', silent]);
    t('a silent music stream is dropped', await musicStreamIsSilent(silent));
    t('a music stream with music is kept', !(await musicStreamIsSilent(tone)));
    const muted = path.join(dir, 'muted.mp3');
    ff(['-i', tone, '-af', muteFilter([{ startSec: 2, endSec: 4 }]), '-c:a', 'libmp3lame', '-b:a', '128k', muted]);
    const part = (from: number, to: number) => {
      const p = path.join(dir, `part-${from}.wav`);
      ff(['-i', muted, '-ss', String(from), '-to', String(to), p]);
      return p;
    };
    const inside = await maxVolumeDb(part(2.3, 3.7));
    const before = await maxVolumeDb(part(0.3, 1.7));
    const after = await maxVolumeDb(part(4.3, 5.7));
    t('the muted stretch is silent', inside !== null && inside < -60, inside);
    t('sound before and after the stretch is untouched', before !== null && before > -30 && after !== null && after > -30, { before, after });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

void withFfmpeg().then(() => {
  if (failed) { process.stdout.write(`\n${failed} check(s) failed\n`); process.exit(1); }
  process.stdout.write('\nall music filter checks passed\n');
  process.exit(0);
});
