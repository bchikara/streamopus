// Check for podcast chapter export: chapter times mapped through an edit with removed words and a sped-up
// part (../planChapters.ts fileChapters), the FFMETADATA file's escaping, the Podcasting 2.0 chapters JSON
// (../podcastChapters.ts), and a real MP3 and M4A cut with ffmpeg, given the chapters by ../renderExtras.ts
// addChapters, read back with ffprobe; the MP3 must carry ID3v2 CTOC and CHAP frames.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/podcast-chapters.check.ts
//
// Needs ffmpeg and ffprobe on the PATH. Nothing else running.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeEditDoc } from '../../../utils/editSchema';
import { escapeMeta, ffmetadata, fileChapters } from '../planChapters';
import { chaptersFileName, contentDisposition, podcastChapters, PODCAST_CHAPTERS_TYPE } from '../podcastChapters';
import { addChapters } from '../renderExtras';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  ok   ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// 1. Times through the edit. A 120 s take; the edit removes three words (12.0-12.4, 30.0-30.6, 47.2-47.5),
// a whole stretch (60-75) and plays 90-110 at 2x.
const made = sanitizeEditDoc({
  v: 1, format: 'landscape',
  clips: [
    { id: 'a', start: 0, end: 12 }, { id: 'b', start: 12.4, end: 30 }, { id: 'c', start: 30.6, end: 47.2 }, { id: 'd', start: 47.5, end: 60 },
    { id: 'e', start: 75, end: 90 }, { id: 'f', start: 90, end: 110, speed: 2 }, { id: 'g', start: 110, end: 120 },
  ],
}, 120);
if (!made.ok) throw new Error(made.message);
const doc = made.doc;
const removed = 0.4 + 0.6 + 0.3;
const total = 120 - removed - 15 - 10;
const take = [
  { startSec: 0, title: 'Welcome' }, { startSec: 20, title: 'Guest story' }, { startSec: 50, title: 'Tools' },
  { startSec: 62, title: 'Cut tangent' }, { startSec: 72, title: 'Back on topic' }, { startSec: 100, title: 'Fast part' }, { startSec: 112, title: 'Wrap up' },
];
const fc = fileChapters(doc, take, total, 1000);
const want = [
  ['Welcome', 0], ['Guest story', 20 - 0.4], ['Tools', 50 - removed],
  // "Cut tangent" (62-72) is all cut; "Back on topic" (72-100) begins where 75 plays; "Fast part" starts
  // 10 s into the 2x clip, so 5 s into it.
  ['Back on topic', 60 - removed], ['Fast part', 75 - removed - 15 + 15 + 5], ['Wrap up', 75 - removed - 15 + 15 + 10 + 2],
].map(([t, s]) => [t, Math.round(Number(s) * 1000) / 1000]);
check(same(fc.map((c) => [c.title, c.start]), want), 'chapter starts move back by the removed words and stretches before them; a cut-away chapter is left out; 2x halves the time inside its clip', { got: fc.map((c) => [c.title, c.start]), want });
check(fc.every((c, i) => c.end === (fc[i + 1]?.start ?? total)), 'each chapter ends where the next starts, the last at the file end');
const inWord = fileChapters(doc, [{ startSec: 0, title: 'A' }, { startSec: 30.2, title: 'Starts inside a removed word' }], total, 1000);
check(inWord[1]?.start === Math.round((30 - 0.4) * 1000) / 1000, 'a chapter starting inside a removed word begins where its material resumes', inWord);

// 2. FFMETADATA escaping.
check(escapeMeta('a=b;c#d\\e') === 'a\\=b\\;c\\#d\\\\e', 'FFMETADATA: = ; # and backslash escaped', escapeMeta('a=b;c#d\\e'));
check(escapeMeta('two\r\nlines\nhere') === 'two lines here', 'FFMETADATA: line breaks become one space');
const meta = ffmetadata([{ start: 0, end: 61.234, title: 'Q&A: #1 = "best"; café' }, { start: 61.234, end: 90, title: 'Next' }]);
check(meta === ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=61234\ntitle=Q&A: \\#1 \\= "best"\\; café\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=61234\nEND=90000\ntitle=Next\n', 'FFMETADATA file: header, millisecond times, escaped title', meta);

// 3. Podcasting 2.0 JSON.
const pj = podcastChapters([{ start: 0.0004, title: ' Intro\n' }, { start: 75.5, title: 'Tools' }, { start: 30.25, title: 'Story' }, { start: 99, title: '   ' }], { durationSec: 120.0004, title: 'Episode 12', fileName: 'Episode 12.mp3' });
check(PODCAST_CHAPTERS_TYPE === 'application/json+chapters' && pj.version === '1.2.0', 'JSON chapters: type application/json+chapters, version 1.2.0');
check(same(pj, {
  version: '1.2.0', title: 'Episode 12', fileName: 'Episode 12.mp3',
  chapters: [{ startTime: 0, endTime: 30.25, title: 'Intro' }, { startTime: 30.25, endTime: 75.5, title: 'Story' }, { startTime: 75.5, endTime: 120, title: 'Tools' }],
}), 'JSON chapters: sorted, first at 0, seconds to the millisecond, end times, empty titles dropped, line breaks removed', pj);
const parsed = JSON.parse(JSON.stringify(pj)) as { chapters: Array<Record<string, unknown>> };
check(parsed.chapters.every((c) => typeof c.startTime === 'number' && typeof c.title === 'string'), 'JSON chapters: every chapter has a numeric startTime and a title');
check(same(podcastChapters([{ start: 3, title: 'Only' }]).chapters, [{ startTime: 0, title: 'Only' }]), 'JSON chapters: no length known, no endTime on the last');
check(chaptersFileName('My show, ep 3.mp3') === 'My show, ep 3.chapters.json' && chaptersFileName('noext') === 'noext.chapters.json', 'JSON file named after the audio file');
const cd = contentDisposition('Bad "name"\r\n.chapters.json');
check(!/[\r\n]/.test(cd) && cd.startsWith('attachment; filename="Bad name.chapters.json"'), 'download header cannot be broken by the name', cd);

// 4. Real files: an MP3 and an M4A of the edited length get the mapped chapters; ffprobe reads them back.
async function realFiles(): Promise<void> {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'podcast-chapters-check-'));
  const ctx = { signal: new AbortController().signal, workDir: work };
  const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
  try {
    const len = total.toFixed(3);
    const mp3 = path.join(work, 'episode.mp3');
    const m4a = path.join(work, 'episode.m4a');
    ff(['-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=44100:duration=${len}`, '-c:a', 'libmp3lame', '-b:a', '64k', mp3]);
    ff(['-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${len}`, '-c:a', 'aac', '-b:a', '64k', m4a]);
    const titled = fc.map((c, i) => (i === 1 ? { ...c, title: 'Guest story; part = 1 #a' } : c));
    await addChapters(mp3, titled, 'mp3', ctx);
    await addChapters(m4a, titled, 'm4a', ctx);
    for (const f of [mp3, m4a]) {
      const out = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_chapters', '-show_streams', '-of', 'json', f]).toString()) as { chapters: Array<{ start_time: string; end_time: string; tags?: { title?: string } }>; streams: Array<{ codec_type: string }> };
      const got = out.chapters.map((c) => [c.tags?.title, Math.round(Number(c.start_time) * 1000) / 1000]);
      check(same(got, titled.map((c) => [c.title, c.start])), `${path.extname(f)}: ffprobe reads every chapter at its edited time with its title`, got);
      check(out.streams.filter((s) => s.codec_type === 'audio').length === 1, `${path.extname(f)}: still exactly one audio stream (an M4A adds its chapter text track)`);
    }
    const head = fs.readFileSync(mp3).subarray(0, 4096).toString('latin1');
    check(head.startsWith('ID3\u0003') && head.includes('CTOC') && head.includes('CHAP'), 'MP3: ID3v2.3 tag with a CTOC table of contents and CHAP frames');
    check((head.match(/CHAP/g) ?? []).length === titled.length, 'MP3: one CHAP frame per chapter', (head.match(/CHAP/g) ?? []).length);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

void realFiles().then(() => {
  process.stdout.write(`\npodcast-chapters: ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}, (e: unknown) => {
  process.stdout.write(`podcast-chapters: crashed — ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
