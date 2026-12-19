// Run: node --experimental-strip-types lib/edit/__checks__/follow.check.mjs
// Follow the speaker: names matched to people, talk found from words and from
// waveforms, and the director's rules (hold a shot, ignore "yeah", show
// everyone on overlaps and quick exchanges, cut just before the first word).
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const F = await import('../follow.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

const PEOPLE = [{ id: 'aaa', name: 'Maya Lee' }, { id: 'bbb', name: 'Tom' }];
/** Words said back to back from `start` for `sec` seconds, about three a second. */
const say = (speaker, start, sec) => Array.from({ length: Math.max(1, Math.round(sec * 3)) }, (_, i) => ({ start: start + i / 3, end: start + (i + 1) / 3 - 0.03, speaker, text: 'w' }));
const who = F.matchSpeakers(['Maya Lee', 'Tom'], PEOPLE);
const run = (words, opts) => F.followSpeaker(F.talksFromWords(words, who), 60, opts);
const S = (r) => r.shots.map((s) => `${s.who === '*' ? 'ALL' : s.who === 'aaa' ? 'M' : 'T'}@${+s.start.toFixed(2)}`).join(' ');

t('names: exact, any case and spacing', who.get('Maya Lee') === 'aaa' && F.matchSpeakers(['  tom '], PEOPLE).get('  tom ') === 'bbb');
t('names: a first name alone, when only one person has it', F.matchSpeakers(['Maya'], PEOPLE).get('Maya') === 'aaa');
const twins = F.matchSpeakers(['Sam', 'Sam 2'], [{ id: 'x', name: 'Sam' }, { id: 'y', name: 'Sam' }]);
t('names: two people with one name ("Sam", "Sam 2") in the take\'s order', twins.get('Sam') === 'x' && twins.get('Sam 2') === 'y');
t('names: someone unknown matches nobody', F.matchSpeakers(['Speaker 3'], PEOPLE).size === 0);
t('words from an unknown speaker are left out', F.talksFromWords([...say('Maya Lee', 0, 3), ...say('Ghost', 4, 3)], who).length === 1);
t('words close together are one stretch of talk; a pause starts another', F.talksFromWords([...say('Tom', 0, 2), ...say('Tom', 2.4, 2), ...say('Tom', 8, 1)], who).map((x) => `${x.start}-${x.end.toFixed(1)}:${x.words}`).join(' ') === '0-4.4:12 8-9.0:3');

const turns = run([...say('Maya Lee', 1, 8), ...say('Tom', 10, 9), ...say('Maya Lee', 20, 10)]);
t('takes turns: one shot each', S(turns) === 'M@0 T@9.75 M@19.75', S(turns));
t('the cut lands a quarter of a second before the first word', near(turns.shots[1].start, 10 - 0.25) && near(turns.shots[2].start, 20 - 0.25));
t('the first shot starts the take, the last one ends it', turns.shots[0].start === 0 && turns.shots[2].end === 60);
t('written as ordinary layout entries with a focus', turns.layouts.length === 3 && turns.layouts[1].kind === 'solo' && turns.layouts[1].focus === 'bbb' && turns.layouts[1].at === 9.75 && new Set(turns.layouts.map((l) => l.id)).size === 3);
t('the style can be speaker-large or picture in picture', run(say('Tom', 0, 5), { style: 'pip' }).layouts[0].kind === 'pip' && run(say('Tom', 0, 5), { style: 'speaker' }).layouts[0].kind === 'speaker');

const yeah = run([...say('Maya Lee', 1, 12), { start: 6, end: 6.4, speaker: 'Tom', text: 'yeah' }, { start: 9, end: 9.3, speaker: 'Tom', text: 'right' }, ...say('Tom', 14, 8)]);
t('"yeah" and "right" do not take the picture', S(yeah) === 'M@0 T@13.75', S(yeah));
const answer = run([...say('Maya Lee', 1, 6), { start: 7.4, end: 7.8, speaker: 'Tom', text: 'No.' }, ...say('Maya Lee', 9, 6)]);
t('a one-word answer between two long turns does not either', S(answer) === 'M@0', S(answer));

const over = run([...say('Maya Lee', 1, 10), ...say('Tom', 7, 10), ...say('Maya Lee', 20, 6)]);
t('talking over each other for a while shows everyone', S(over) === 'M@0 ALL@6.75 T@10.97 M@19.75' && over.layouts[1].kind === 'grid' && over.layouts[1].focus === undefined, S(over));
t('leaving the overlap is not led (nobody started talking there)', near(over.shots[2].start, 11, 0.05));
const brief = run([...say('Maya Lee', 1, 8), ...say('Tom', 8.4, 9)]);
t('a brief overlap at a hand-over goes to whoever carries on', S(brief).startsWith('M@0 T@') && !S(brief).includes('ALL'), S(brief));

const quick = run([...say('Maya Lee', 1, 9), ...say('Tom', 10.2, 1.2), ...say('Maya Lee', 12, 1.3), ...say('Tom', 14, 1.2), ...say('Maya Lee', 16, 1.2), ...say('Tom', 18, 12)]);
t('a quick exchange shows everyone instead of cutting back and forth', S(quick).includes('ALL') && quick.shots.length <= 4, S(quick));
const every = (r, min) => r.shots.every((s, i) => i === r.shots.length - 1 || s.end - s.start >= min - 0.001);
t('no shot is shorter than the shortest shot', every(quick, 2.5) && every(over, 2.5) && every(yeah, 2.5));
const overTwo = run([...say('Maya Lee', 1, 10), ...say('Tom', 9, 10), ...say('Maya Lee', 22, 6)]);
t('a two-second talk-over is held as a shot of everyone, long enough to read', S(overTwo).includes('ALL') && every(overTwo, 2.5), S(overTwo));
const rapid = run([...say('Maya Lee', 1, 9), ...say('Tom', 10.1, 0.7), ...say('Maya Lee', 10.9, 1.1), ...say('Tom', 12.1, 0.8), ...say('Maya Lee', 13, 1.1), ...say('Tom', 14.2, 0.9), ...say('Maya Lee', 15.3, 12)]);
t('short lines traded back and forth are an exchange, not interjections', S(rapid).includes('ALL') && every(rapid, 2.5), S(rapid));
const lone = run([...say('Maya Lee', 1, 10), ...say('Tom', 11.5, 1.2), ...say('Maya Lee', 13.2, 10)]);
t('one short line between two turns of the same person is skipped', S(lone) === 'M@0', S(lone));
t('a calmer pace holds shots longer', run([...say('Maya Lee', 1, 5), ...say('Tom', 6.5, 3), ...say('Maya Lee', 10, 9)], { minShot: 4 }).shots.length < run([...say('Maya Lee', 1, 5), ...say('Tom', 6.5, 3), ...say('Maya Lee', 10, 9)], { minShot: 2 }).shots.length);
t('silence stays on whoever had the picture', S(run([...say('Tom', 2, 4), ...say('Maya Lee', 30, 5)])) === 'T@0 M@29.75');
t('nobody talking gives nothing', run([]) === null);

const long = [];
for (let i = 0; i < 400; i++) long.push(...say(i % 2 ? 'Tom' : 'Maya Lee', i * 4, 3.5));
const capped = F.followSpeaker(F.talksFromWords(long, who), 1600, { max: 120 });
t('more shots than an edit can hold: the shortest are dropped until they fit', capped.layouts.length <= 120 && capped.layouts.length > 100, String(capped.layouts.length));

// Waveforms: 20 points a second. Maya talks 1-6 s and 12-18 s, Tom 7-11 s; each hears the other faintly.
const per = 20;
const wave = (loud, bleed) => Array.from({ length: 20 * per }, (_, k) => { const s = k / per; const on = loud.some(([a, b]) => s >= a && s < b); const other = bleed.some(([a, b]) => s >= a && s < b); return on ? 0.5 + 0.2 * Math.sin(k) : other ? 0.08 : 0.01; });
const M = [[1, 6], [12, 18]];
const T = [[7, 11]];
const heard = F.talksFromPeaks([{ person: 'aaa', per, peaks: wave(M, T) }, { person: 'bbb', per, peaks: wave(T, M) }]);
t('waveforms: each person\'s talk is found, the other voice leaking in is not', heard.map((x) => `${x.person === 'aaa' ? 'M' : 'T'}${Math.round(x.start)}-${Math.round(x.end)}`).join(' ') === 'M1-6 T7-11 M12-18', heard.map((x) => `${x.person}${x.start}-${x.end}`).join(' '));
t('waveforms: the shots follow them', S(F.followSpeaker(heard, 20)) === 'M@0 T@6.75 M@11.75', S(F.followSpeaker(heard, 20)));
t('waveforms: a silent track is nobody talking', F.talksFromPeaks([{ person: 'aaa', per, peaks: new Array(200).fill(0) }]).length === 0);

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
