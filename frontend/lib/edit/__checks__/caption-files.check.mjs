// Run: node --experimental-strip-types lib/edit/__checks__/caption-files.check.mjs
// Caption and transcript files (lib/edit/captionFiles.ts, subtitleFile.ts, docx.ts):
// cues in EDITED time through cuts, reordering, 2x speed, a freeze frame and an
// added source; SRT and VTT formatting (numbering, millisecond rounding, 42
// characters a line, at most 2 lines, escaping, speaker names); hidden words
// left out, word fixes and manual splits applied; a range cut out of the cues;
// transcripts as TXT and Markdown with speakers, timestamps and chapters; the
// .docx is a valid zip whose word/document.xml holds the paragraphs.
import { registerHooks } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const C = await import('../captions.ts');
const S = await import('../subtitleFile.ts');
const F = await import('../captionFiles.ts');
const D = await import('../docx.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

/** Words every 0.3 s from `at`, from a sentence, said by `speaker`. */
function speech(text, at = 0, speaker) {
  return text.split(' ').map((w, i) => ({ start: +(at + i * 0.3).toFixed(3), end: +(at + i * 0.3 + 0.26).toFixed(3), text: w, ...(speaker ? { speaker } : {}) }));
}
const A = speech('So today I want to talk about the way we record podcasts at home, because most people get the basics wrong.', 0, 'ana');
const B = speech('The first thing is the room. A small room with soft things in it sounds better than a big empty one.', 10, 'ben');
const WORDS = [...A, ...B];
const cap = (extra = {}) => ({ on: true, style: 'pop', ...extra });
const edit = (clips, extra = {}) => ({ clips, captions: cap(extra), format: 'portrait' });
const allWords = (cues) => cues.flatMap((c) => c.lines.flatMap((l) => l.words));
const near = (a, b, e = 0.002) => Math.abs(a - b) <= e;

// --- the standard layout: 42 characters, 2 lines, even when the burned-in look is one word at a time in portrait
let cues = F.editFileCues(WORDS, edit([{ start: 0, end: 20 }]), 'standard');
const video = F.editFileCues(WORDS, edit([{ start: 0, end: 20 }]), 'video');
t('as on the video: the burned-in cues (one word each in this look)', video.every((c) => c.lines.length === 1 && c.lines[0].words.length === 1));
t('standard: lines up to 42 characters', cues.every((c) => c.lines.every((l) => l.text.length <= 42)), cues.map((c) => c.lines.map((l) => l.text.length)).join(','));
t('standard: at most 2 lines a cue, and some use both', cues.every((c) => c.lines.length <= 2) && cues.some((c) => c.lines.length === 2));
t('standard: every word kept, in order', allWords(cues).map((w) => w.raw).join(' ') === WORDS.map((w) => w.text).join(' '));
t('a cue never mixes speakers', cues.every((c) => allWords([c]).every((w) => WORDS[w.index].speaker === c.speaker)));
const srt = S.srtOf(C.fileCuesOf(cues));
t('SRT: numbered from 1, comma milliseconds, blank line between cues', /^1\n00:00:00,000 --> 00:00:0\d,\d{3}\nSo today/.test(srt) && srt.split('\n\n').length === cues.length && srt.includes(`\n\n${cues.length}\n`));
t('SRT: every text line within 42', srt.split('\n').filter((l) => l && !/^\d+$/.test(l) && !l.includes('-->')).every((l) => l.length <= 42));

// --- through a cut and reordering: B's part plays first, then A's from 1.2 s
cues = F.editFileCues(WORDS, edit([{ start: 10, end: 13 }, { start: 1.2, end: 4 }]), 'standard');
let w = allWords(cues);
t('reordered: B\'s words first at edited 0', w[0].raw === 'The' && near(w[0].start, 0));
const firstA = w.find((x) => x.raw === 'talk');
t('after the cut: A\'s words follow at 3 s + their offset', firstA && near(firstA.start, 3 + (A[5].start - 1.2)), firstA?.start);
t('no cue spans the cut', cues.every((c) => c.end <= 3 + 0.0005 || c.start >= 3 - 0.0005));
t('cut words are gone', !w.some((x) => x.raw === 'So'));

// --- 2x speed: a word at 2.4 s of the take plays at 1.2 s
cues = F.editFileCues(WORDS, edit([{ start: 0, end: 6, speed: 2 }]), 'standard');
w = allWords(cues);
t('2x speed: times halve', near(w[8].start, A[8].start / 2) && near(w[8].end, A[8].end / 2), `${w[8].start}`);

// --- a freeze frame in the middle holds 2 s of silence
cues = F.editFileCues(WORDS, edit([{ start: 0, end: 3 }, { start: 3, end: 3, hold: 2 }, { start: 3, end: 6 }]), 'standard');
w = allWords(cues);
const after = w.find((x) => x.index === 10);
t('freeze frame: words after it move by the hold', after && near(after.start, A[10].start + 2), after?.start);
t('freeze frame: nothing is captioned over it', !cues.some((c) => c.start < 5 - 0.001 && c.end > 3 + 0.001 && allWords([c]).some((x) => x.start >= 3 && x.start < 5)));

// --- an added source sits at SOURCE_STRIDE on the source axis
const STRIDE = 100000;
const added = speech('Hello from the second file.', STRIDE + 1, 'cy');
cues = F.editFileCues([...WORDS, ...added], edit([{ start: 0, end: 2 }, { start: STRIDE + 1, end: STRIDE + 3 }]), 'standard');
w = allWords(cues);
const hello = w.find((x) => x.raw === 'Hello');
t('multi-source: the added file\'s words play after the take\'s 2 s', hello && near(hello.start, 2), hello?.start);

// --- hidden words, fixes, splits
cues = F.editFileCues(WORDS, edit([{ start: 0, end: 20 }], { hidden: [{ start: A[2].start, end: A[4].end }], splits: [A[8].start] }), 'standard');
w = allWords(cues);
t('hidden words left out of the file', !w.some((x) => x.raw === 'want' || x.raw === 'to' && x.index === 4) && !S.srtOf(C.fileCuesOf(cues)).includes('want'));
t('a manual split starts a new cue there', cues.some((c) => c.lines[0].words[0].index === 8));
const fixed = WORDS.map((x, i) => (i === 1 ? { ...x, text: 'Today,' } : x));
t('word fixes (the corrected transcript) are in the file', S.srtOf(C.fileCuesOf(F.editFileCues(fixed, edit([{ start: 0, end: 20 }]), 'standard'))).includes('So Today,'));
t('a manual line break is kept in the standard layout', F.editFileCues(WORDS, edit([{ start: 0, end: 20 }], { lineBreaks: [A[3].start] }), 'standard')[0].lines[1]?.words[0].index === 3);

// --- formatting details
const fc = [{ start: 0.0004, end: 1.2346, text: 'a <b> & --> c', speaker: 'Ana' }, { start: 3661.5, end: 3662, text: 'line one\n\nline two', speaker: 'Ana' }, { start: 3663, end: 3664, text: 'x', speaker: 'Ben' }];
const s2 = S.srtOf(fc);
t('SRT: milliseconds rounded, hours shown', s2.includes('00:00:00,000 --> 00:00:01,235') && s2.includes('01:01:01,500 --> 01:01:02,000'));
t('SRT: speaker name only where the speaker changes', s2.includes('Ana: a <b>') && !s2.includes('Ana: line one') && s2.includes('Ben: x'));
t('SRT: blank lines inside a cue removed', s2.includes('line one\nline two'));
const v2 = S.vttOf(fc);
t('VTT: header, dot times, numbered ids', v2.startsWith('WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.235\n'));
t('VTT: markup escaped so --> cannot end a cue', v2.includes('a &lt;b&gt; &amp; --&gt; c'));
t('VTT: speakers as voice spans', v2.includes('<v Ana>a &lt;b&gt;') && v2.includes('<v Ben>x'));
t('names map speaker labels', C.fileCuesOf(F.editFileCues(WORDS, edit([{ start: 0, end: 20 }]), 'standard'), { ana: 'Ana Ruiz' })[0].speaker === 'Ana Ruiz');

// --- a part of the edit, and what the server accepts
const win = S.windowCues([{ start: 1, end: 3, text: 'a' }, { start: 4, end: 6, text: 'b' }, { start: 7, end: 8, text: 'c' }], 2, 5);
t('window: shifted to the part, cut at its ends, outside dropped', JSON.stringify(win) === '[{"start":0,"end":1,"text":"a"},{"start":2,"end":3,"text":"b"}]');
t('server check: cleans and sorts', JSON.stringify(S.cleanCues([{ start: 2, end: 3, text: ' b\u0007 ' }, { start: 0.12345, end: 1, text: 'a', speaker: 'Ana' }, { start: 4, end: 4, text: 'empty' }])) === '[{"start":0.123,"end":1,"text":"a","speaker":"Ana"},{"start":2,"end":3,"text":"b"}]');
t('server check: refuses what is not cues', typeof S.cleanCues('x') === 'string' && typeof S.cleanCues([{ start: 'a', end: 1, text: 'x' }]) === 'string' && typeof S.cleanCues([{ start: 0, end: 1, text: 'x'.repeat(S.MAX_CUE_CHARS + 1) }]) === 'string');
t('track language codes', S.trackLanguage('en') === 'eng' && S.trackLanguage('pt-BR') === 'por' && S.trackLanguage('') === 'und' && S.trackLanguage('fil') === 'fil');

// --- transcripts
const tcues = F.editFileCues(WORDS, edit([{ start: 0, end: 20 }]), 'standard');
const paras = F.paragraphsOf(tcues, [{ start: 10, title: 'The room' }], { ana: 'Ana', ben: 'Ben' });
t('paragraphs by speaker, names applied', paras.length === 2 && paras[0].speaker === 'Ana' && paras[1].speaker === 'Ben' && paras[0].text.startsWith('So today I want') && paras[0].text.endsWith('wrong.'));
let doc = F.transcriptDoc('My show', paras, [{ start: 0, title: 'Intro' }, { start: 10, title: 'The room' }], true);
const txt = F.transcriptTxt(doc);
t('TXT: title, chapters underlined, speaker and time labels', txt.startsWith('My show\n\nIntro [00:00]\n') && txt.includes('Ana  [00:00]\nSo today') && txt.includes('The room [00:10]\n----') && txt.includes('Ben  [00:10]\nThe first'));
doc = F.transcriptDoc('My show', paras, [], false);
t('TXT without timestamps: the name only where the speaker changes', F.transcriptTxt(doc) === `My show\n\nAna\n${paras[0].text}\n\nBen\n${paras[1].text}\n`);
const mdDoc = F.transcriptDoc('A *bold* show', paras, [{ start: 10, title: 'Room #1' }], true);
const mdText = F.transcriptMd(mdDoc);
t('Markdown: # title escaped, ## chapters, bold speakers with time', mdText.startsWith('# A \\*bold\\* show\n\n**Ana** [00:00]  \nSo today') && mdText.includes('## Room \\#1 (00:10)'));
t('one long form from an hour on', F.timeOf(3725, true) === '1:02:05' && F.timeOf(65, false) === '01:05');
const long = F.paragraphsOf(F.editFileCues(speech(Array.from({ length: 300 }, (_, i) => (i % 10 === 9 ? 'end.' : 'word')).join(' ')), edit([{ start: 0, end: 100 }]), 'standard'));
t('a long monologue is split into paragraphs at sentence ends', long.length >= 2 && long.every((p) => p.text.endsWith('end.')));
const take = F.takeFileCues(WORDS);
t('raw take (Library): standard cues over the whole take', take.length > 0 && allWords(take).length === WORDS.length && take.every((c) => c.lines.every((l) => l.text.length <= 42)));

// --- DOCX
const docx = D.transcriptDocx(F.transcriptDoc('Show & <tell>', paras, [{ start: 10, title: 'The room' }], true));
/** Reads a stored zip: name to bytes, checking every CRC. */
function unzipStored(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const end = buf.byteLength - 22;
  if (v.getUint32(end, true) !== 0x06054b50) throw new Error('no end record');
  const count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  const out = new Map();
  for (let i = 0; i < count; i++) {
    if (v.getUint32(at, true) !== 0x02014b50) throw new Error('bad central entry');
    const size = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true);
    const local = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(buf.subarray(at + 46, at + 46 + nameLen));
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = buf.subarray(start, start + size);
    if (D.crc32(data) !== v.getUint32(at + 16, true)) throw new Error(`bad crc ${name}`);
    out.set(name, new TextDecoder().decode(data));
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return out;
}
let parts = null;
try { parts = unzipStored(docx); } catch (e) { t('DOCX: a readable zip', false, e.message); }
if (parts) {
  t('DOCX: has the parts Word needs', ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/_rels/document.xml.rels'].every((n) => parts.has(n)));
  const xml = parts.get('word/document.xml');
  t('DOCX: title escaped, chapter as Heading1, speaker bold, paragraphs', xml.includes('Show &amp; &lt;tell&gt;') && xml.includes('<w:pStyle w:val="Heading1"/>') && xml.includes('The room') && xml.includes('<w:b/></w:rPr><w:t xml:space="preserve">Ana</w:t>') && xml.includes(paras[1].text));
  t('CRC32 of a known string', D.crc32(new TextEncoder().encode('123456789')) === 0xcbf43926);
}
const unzip = spawnSync('unzip', ['-v'], { encoding: 'utf8' });
if (unzip.status === 0) {
  const dir = mkdtempSync(path.join(tmpdir(), 'cue-docx-'));
  const file = path.join(dir, 't.docx');
  writeFileSync(file, docx);
  const r = spawnSync('unzip', ['-t', file], { encoding: 'utf8' });
  t('DOCX: unzip -t finds no errors', r.status === 0 && /No errors detected/.test(r.stdout), r.stdout.split('\n').slice(-2).join(' '));
  rmSync(dir, { recursive: true, force: true });
}

console.log(fail ? `\n${fail} failed` : '\nALL PASS');
process.exit(fail ? 1 : 0);
