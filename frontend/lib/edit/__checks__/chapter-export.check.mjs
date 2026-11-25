// Run: node --experimental-strip-types lib/edit/__checks__/chapter-export.check.mjs
// Chapters for podcast export, the editor side (lib/edit/chapters.ts): a typed start ("12:30") read as
// seconds, markers turned into chapters (10 s apart, a 0:00 chapter first), the list mapped through
// removed words into edited time, and the YouTube text and checks on that edited list.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const C = await import('../chapters.ts');
let fail = 0;
let n = 0;
const t = (name, ok, extra = '') => { n++; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const doc = (clips) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' } });

// ---- typed times
t('m:ss', C.parseStamp('1:05') === 65);
t('h:mm:ss', C.parseStamp('1:02:03') === 3723);
t('plain seconds and decimals', C.parseStamp('75') === 75 && C.parseStamp(' 75.5 ') === 75.5 && C.parseStamp('0:12.25') === 12.25);
t('not a time', [ '', 'abc', '1:75', '1::2', '-3', '1:2:3:4' ].every((s) => C.parseStamp(s) === null));

// ---- markers to chapters
{
  const r = C.addPoints([], [{ start: 95, title: 'Second topic' }, { start: 40, title: 'First topic' }, { start: 45, title: 'Too close' }]);
  t('markers: a 0:00 chapter first, sorted, one within 10 s skipped', r.ok && JSON.stringify(r.chapters.map((c) => [c.start, c.title])) === JSON.stringify([[0, 'Introduction'], [40, 'First topic'], [95, 'Second topic']]) && r.added === 2, JSON.stringify(r));
  const near = C.addPoints([], [{ start: 3, title: 'Opening' }, { start: 30, title: 'Next' }]);
  t('markers: one in the first 10 s becomes the 0:00 chapter', near.ok && near.chapters[0].start === 0 && near.chapters[0].title === 'Opening' && near.chapters.length === 2, JSON.stringify(near));
  const have = [{ id: 'a', start: 0, title: 'Intro' }, { id: 'b', start: 60, title: 'Kept' }];
  const none = C.addPoints(have, [{ start: 55, title: 'Dup' }, { start: 5, title: 'Dup 2' }]);
  t('markers all near chapters: refused with a reason', !none.ok && /10 seconds/.test(none.message));
  const kept = C.addPoints(have, [{ start: 120, title: '  New\n topic ' }]);
  t('existing chapters keep their ids, new title cleaned', kept.ok && kept.chapters[0].id === 'a' && kept.chapters[1].id === 'b' && kept.chapters[2].title === 'New topic' && kept.chapters[2].id === C.NEW_CHAPTER_ID);
}

// ---- through removed words: three words removed (12.0-12.4, 30.0-30.6, 47.2-47.5), 60-75 removed
{
  const d = doc([[0, 12], [12.4, 30], [30.6, 47.2], [47.5, 60], [75, 120]]);
  const lists = [{ recordingId: 'r', at: 0, chapters: [{ id: '1', start: 0, title: 'Welcome' }, { id: '2', start: 20, title: 'Story' }, { id: '3', start: 50, title: 'Tools' }, { id: '4', start: 62, title: 'Gone' }, { id: '5', start: 72, title: 'Back' }, { id: '6', start: 100, title: 'End' }] }];
  const { shown, hidden } = C.chaptersInEdit(d, lists);
  const want = [[0, 'Welcome'], [19.6, 'Story'], [48.7, 'Tools'], [58.7, 'Back'], [83.7, 'End']];
  t('edited times: each start moves back by what was removed before it; an all-cut chapter is hidden', JSON.stringify(shown.map((c) => [c.edited, c.title])) === JSON.stringify(want) && hidden === 1, JSON.stringify(shown.map((c) => [c.edited, c.title])));
  t('YouTube text from the edited list, first line 0:00', C.youtubeText(shown) === '0:00 Welcome\n0:19 Story\n0:48 Tools\n0:58 Back\n1:23 End', C.youtubeText(shown));
  const p = C.youtubeProblems(shown, 103.7);
  t('YouTube: 10 s exactly in the edit passes', p.every((x) => x.level !== 'block'), JSON.stringify(p));
  // Cutting 2 more seconds out of "Tools" leaves it 8 s long in the edit: flagged before anyone pastes it.
  const shorter = C.chaptersInEdit(doc([[0, 12], [12.4, 30], [30.6, 47.2], [47.5, 52], [54, 60], [75, 120]]), lists).shown;
  const q = C.youtubeProblems(shorter, 101.7);
  t('YouTube: a chapter cut under 10 s is flagged with its length', q.some((x) => x.level === 'block' && /"Tools" is 8 s long/.test(x.text)), JSON.stringify(q));
}

console.log(`\n${n - fail}/${n} passed`);
if (fail) process.exit(1);
