// Standalone check for captions as files with an export (utils/subtitleFile.ts, exportOptions.ts, renderExtras.ts addSubtitles).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-subtitles.check.ts
//   needs: ffmpeg and ffprobe
//
// Asserts the editor's twin (frontend/lib/edit/subtitleFile.ts) is the same code and makes the same SRT and VTT;
// the export options take captions only for video (file and track) and audio (file), refuse a broken cue list and
// keep exports without captions exactly as before; and a real MP4 with chapters, given a mov_text track, keeps
// picture, sound and chapters, shows a subtitle stream tagged with the language, whose cues start
// and end where they were asked (ffprobe packets), cut to a part of the edit.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { cleanCues, srtOf, trackLanguage, vttOf, windowCues, type FileCue } from '../../../utils/subtitleFile';
import { exportOptions, optionsKey } from '../exportOptions';
import { addChapters, addSubtitles } from '../renderExtras';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

// The editor's twin is the same code.
const body = (file: string) => { const s = fs.readFileSync(file, 'utf8'); return s.slice(s.indexOf('\n */\n') + 4); };
check(body(path.resolve(__dirname, '../../../utils/subtitleFile.ts')) === body(path.resolve(__dirname, '../../../../../frontend/lib/edit/subtitleFile.ts')), 'frontend/lib/edit/subtitleFile.ts is the same code below its header');

const CUES: FileCue[] = [
  { start: 0.2, end: 1.4, text: 'Hello and welcome\nto the show.', speaker: 'Ana' },
  { start: 1.6, end: 2.6, text: 'Thanks for having me.', speaker: 'Ben' },
  { start: 3.1, end: 3.9, text: 'Let us begin.', speaker: 'Ana' },
];
const srt = srtOf(CUES);
check(srt === '1\n00:00:00,200 --> 00:00:01,400\nAna: Hello and welcome\nto the show.\n\n2\n00:00:01,600 --> 00:00:02,600\nBen: Thanks for having me.\n\n3\n00:00:03,100 --> 00:00:03,900\nAna: Let us begin.\n', 'SRT exactly as the editor writes it', srt);
check(vttOf(CUES).startsWith('WEBVTT\n\n1\n00:00:00.200 --> 00:00:01.400\n<v Ana>Hello and welcome\nto the show.\n'), 'VTT exactly as the editor writes it');

// Export options.
const asked = { cues: CUES, sidecar: true, track: true, language: 'en' };
const video = exportOptions({ subtitles: asked }, 'video', 10, null);
check(typeof video === 'object' && video.subtitles?.sidecar === true && video.subtitles.track === true && video.subtitles.cues.length === 3 && video.subtitles.language === 'en', 'video: captions file and track kept with the cues');
const audio = exportOptions({ subtitles: asked }, 'audio', 10, null, 'mp3');
check(typeof audio === 'object' && audio.subtitles?.sidecar === true && audio.subtitles.track === false, 'audio: a file next to it, never a track');
check(typeof exportOptions({ subtitles: asked }, 'gif', 10, null) === 'object' && !(exportOptions({ subtitles: asked, range: { from: 0, to: 5 } }, 'gif', 10, null) as { subtitles?: unknown }).subtitles, 'GIF: no captions');
check(!(exportOptions({ subtitles: { cues: CUES } }, 'video', 10, null) as { subtitles?: unknown }).subtitles, 'neither file nor track: nothing stored');
check(!(exportOptions({ subtitles: { cues: [], sidecar: true } }, 'video', 10, null) as { subtitles?: unknown }).subtitles, 'no cues: nothing stored');
check(typeof exportOptions({ subtitles: { cues: 'x', sidecar: true } }, 'video', 10, null) === 'string', 'a broken cue list is refused in words');
check(!(exportOptions({ subtitles: { ...asked, language: 'en"; rm' } }, 'video', 10, null) as { subtitles?: { language?: string } }).subtitles?.language, 'an odd language is dropped');
check(optionsKey({}) === '::::' && optionsKey({ subtitles: { cues: CUES, sidecar: true, track: false } }) === '::::' + ':ccf', 'the active key changes only when captions are asked for');
check(typeof cleanCues(Array.from({ length: 12001 }, () => ({ start: 0, end: 1, text: 'x' }))) === 'string', 'too many cues refused');
check(trackLanguage('en') === 'eng', 'language tag');

// A real MP4: chapters, then a subtitle track; ffprobe reads it back.
function probe(file: string, args: string[]): unknown {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', ...args, file], { encoding: 'utf8' }));
}
async function realFile(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-subs-'));
  const ctx = { signal: new AbortController().signal, workDir: dir };
  try {
    const file = path.join(dir, 'export.mp4');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
    await addChapters(file, [{ start: 0, end: 3, title: 'Intro' }, { start: 3, end: 6, title: 'Main' }], 'mp4', ctx);
    // A part of the edit from 1 s: the first cue is cut to start at 0, the others move back by 1 s.
    const cues = windowCues(CUES, 1, 7);
    await addSubtitles(file, srtOf(cues), trackLanguage('en'), ctx);
    const s = probe(file, ['-show_streams', '-show_chapters']) as { streams: Array<{ codec_type: string; codec_name: string; tags?: { language?: string } }>; chapters: Array<{ tags?: { title?: string } }> };
    const sub = s.streams.find((x) => x.codec_type === 'subtitle');
    check(s.streams.some((x) => x.codec_type === 'video') && s.streams.some((x) => x.codec_type === 'audio'), 'picture and sound kept');
    check(sub?.codec_name === 'mov_text' && sub.tags?.language === 'eng', 'a mov_text subtitle stream tagged eng', sub);
    check(s.chapters.map((c) => c.tags?.title).join(',') === 'Intro,Main', 'chapters kept', s.chapters);
    check(s.streams.filter((x) => x.codec_type === 'subtitle').length === 1, 'one subtitle stream (the chapter track is not copied as a second one)');
    const p = probe(file, ['-select_streams', 's', '-show_packets', '-show_entries', 'packet=pts_time,duration_time']) as { packets: Array<{ pts_time: string; duration_time: string }> };
    // mov_text writes empty samples in the gaps: the timed samples with text are the ones with our times.
    const times = p.packets.map((x) => [Number(x.pts_time), Number(x.pts_time) + Number(x.duration_time)]);
    const want = cues.map((c) => [c.start, c.end]);
    const found = want.every(([a, b]) => times.some(([x, y]) => Math.abs(x - a) < 0.002 && Math.abs(y - b) < 0.002));
    check(found && want[0][0] === 0 && want[0][1] === 0.4, 'cue times in the file are the asked ones, moved to the part', { want, times });
    const text = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-map', '0:s:0', '-f', 'srt', 'pipe:1'], { encoding: 'utf8' });
    check(text.includes('Ana: Hello and welcome') && text.includes('Thanks for having me.'), 'the words read back from the track', text.slice(0, 200));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

realFile().then(() => {
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}, (error: Error) => {
  process.stdout.write(`  FAIL real file: ${error.message}\n\n${pass} passed, ${fail + 1} failed\n`);
  process.exit(1);
});
