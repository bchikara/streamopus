// Run (from frontend/): node --experimental-strip-types components/tape/library/__checks__/chapterText.check.mjs
// The text people paste into YouTube and Spotify, and the small rules the chapter list uses.
const C = await import('../chapterText.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const ch = (start, title, id = String(start)) => ({ id, start, title, source: 'auto', edited: false });

const list = [ch(0, 'Intro'), ch(97.4, 'Why push beats pull'), ch(605, 'Set it up')];
t('YouTube lines', C.chaptersText(list, 'youtube') === '0:00 Intro\n1:37 Why push beats pull\n10:05 Set it up', C.chaptersText(list, 'youtube'));
t('Spotify lines', C.chaptersText(list, 'spotify') === '(00:00) Intro\n(01:37) Why push beats pull\n(10:05) Set it up', C.chaptersText(list, 'spotify'));
const long = [...list, ch(3723, 'Past the hour')];
t('hours on every line once any chapter passes an hour', C.chaptersText(long, 'youtube') === '0:00:00 Intro\n0:01:37 Why push beats pull\n0:10:05 Set it up\n1:02:03 Past the hour', C.chaptersText(long, 'youtube'));
t('Spotify with hours', C.chaptersText(long, 'spotify').endsWith('(01:02:03) Past the hour') && C.chaptersText(long, 'spotify').startsWith('(00:00:00) Intro'));
t('sorted by time, first line forced to 0:00', C.chaptersText([ch(50, 'B'), ch(4, 'A')], 'youtube') === '0:00 A\n0:50 B');
t('a line break in a title cannot split a chapter', C.chaptersText([ch(0, 'One\ntwo')], 'youtube') === '0:00 One two');
t('stamp', C.stamp(0) === '0:00' && C.stamp(59.9) === '0:59' && C.stamp(3600) === '1:00:00' && C.stamp(-3) === '0:00');

t('warns under three chapters', C.pasteWarning(list.slice(0, 2), 'youtube').includes('3 or more'));
t('no warning for three', C.pasteWarning(list, 'youtube') === '' && C.pasteWarning(list, 'spotify') === '');
t('Spotify warns when two are under 30 s apart', C.pasteWarning([ch(0, 'A'), ch(20, 'B'), ch(90, 'C')], 'spotify').includes('30 seconds') && C.pasteWarning([ch(0, 'A'), ch(20, 'B'), ch(90, 'C')], 'youtube') === '');

t('current chapter', C.currentChapter(list, 0) === '0' && C.currentChapter(list, 97.4) === '97.4' && C.currentChapter(list, 300) === '97.4' && C.currentChapter(list, 9999) === '605');
t('nothing playing in an empty list', C.currentChapter([], 5) === null);
t('a start needs 10 s from the others', !C.canStartAt(list, 100) && C.canStartAt(list, 120) && C.canStartAt(list, 100, '97.4'));

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
