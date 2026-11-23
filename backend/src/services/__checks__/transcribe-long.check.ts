/**
 * Checks how a long file is cut into pieces for Whisper (services/transcribeLong.ts).
 *   run: npx tsx src/services/__checks__/transcribe-long.check.ts
 */
import { cutPoints, parseSilences, shiftWords, PIECE_SEC, WINDOW_SEC } from '../transcribeLong';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  PASS ${name}\n`); } else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;

// silencedetect output, including a pause still open at the end.
const stderr = [
  '[silencedetect @ 0x1] silence_start: 0',
  '[silencedetect @ 0x1] silence_end: 1.25 | silence_duration: 1.25',
  '[silencedetect @ 0x1] silence_start: 296.4',
  '[silencedetect @ 0x1] silence_end: 297.6 | silence_duration: 1.2',
  'size=N/A time=00:10:00.00 bitrate=N/A speed= 900x',
  '[silencedetect @ 0x1] silence_start: 598.5',
].join('\n');
const q = parseSilences(stderr, 600);
ok('three pauses read', q.length === 3, q);
ok('a pause open at the end ends at the file end', near(q[2].start, 598.5) && near(q[2].end, 600), q[2]);

// No cut for a file up to one piece and a window long.
ok('5:20 file: one piece', cutPoints(PIECE_SEC + WINDOW_SEC, []).length === 0);
ok('5:31 file: two pieces', cutPoints(PIECE_SEC + WINDOW_SEC + 1, []).length === 1);

// Without pauses: exactly every five minutes.
const plain = cutPoints(3600, []);
ok('an hour without pauses: 11 cuts', plain.length === 11, plain);
ok('cuts every 300 s', plain.every((c, i) => near(c, 300 * (i + 1))), plain);

// A pause near the mark: cut in its middle.
const atPause = cutPoints(700, [{ start: 290, end: 292 }]);
ok('cut in the middle of the pause near 5:00', near(atPause[0], 291), atPause);

// The longest pause in the window wins; only its part inside the window counts.
const longest = cutPoints(700, [{ start: 280, end: 281 }, { start: 310, end: 313 }, { start: 200, end: 290 }]);
ok('longest pause inside the window (270-290 counts 20 s)', near(longest[0], 280), longest);

// A pause outside the window is ignored.
const far = cutPoints(700, [{ start: 200, end: 205 }]);
ok('a pause far from the mark is not used', near(far[0], 300), far);

// Marks move with the cut before them, and every piece stays at most a piece and a window long.
const many = cutPoints(5400, [{ start: 320, end: 321 }, { start: 595, end: 596 }]);
const edges = [0, ...many, 5400];
const lengths = edges.slice(1).map((e, i) => e - edges[i]);
ok('every piece at most 330 s', lengths.every((l) => l <= PIECE_SEC + WINDOW_SEC + 1e-9), lengths);
ok('every piece at least 30 s', lengths.every((l) => l >= WINDOW_SEC - 1e-9), lengths);
ok('second cut follows the first', near(many[0], 320.5) && near(many[1], 595.5), many.slice(0, 2));

// Words move onto the whole file's clock and keep their other fields.
const moved = shiftWords([{ start: 0.5, end: 0.9, text: 'hi', confidence: 0.8 }], 300.25);
ok('words shifted by the piece start', near(moved[0].start, 300.75) && near(moved[0].end, 301.15) && moved[0].confidence === 0.8, moved);

process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
