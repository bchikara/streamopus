// Run: node --experimental-strip-types lib/edit/__checks__/jl-cut.check.mjs
// J and L cuts on a cut (lib/edit/jlCut.ts): both sounds become rows, only the sound edit point
// moves (pictures stay), the amount is read back from the rows, it is held to the footage there
// and to each clip's length, switching J to L and back is the same call, Plain puts the sounds
// back on their clips, the rows follow their pictures through an earlier cut, and clips that
// cannot take one say why.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const J = await import('../jlCut.ts');
const A = await import('../clipAudio.ts');
const D = await import('../doc.ts');
const S = await import('../sounds.ts');
let fail = 0;
let n = 0;
const t = (name, ok, extra = '') => { n++; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); };
const near = (a, b, e = 1e-6) => typeof a === 'number' && Math.abs(a - b) < e;
const base = (clips, sounds = []) => ({ v: 1, format: 'landscape', clips, people: {}, layouts: [], overlays: [], sounds, captions: {}, audio: { loudness: '-16' } });
const row = (d, id) => A.detachedRowOf(d, id);

// a plays take 10..20 at 0..10; b plays take 40..50 at 10..20.
const d0 = base([{ id: 'a', start: 10, end: 20 }, { id: 'b', start: 40, end: 50 }]);
t('a plain cut reads as none', J.jlOf(d0, 'b').kind === null);
const j = J.setJl(d0, 'b', 'j', 0.5, 100);
t('J-cut: one new document with one label', j.ok && j.label === 'J-cut, 0.5 s');
t('J-cut: both clips are silent pictures, their sounds are rows', j.ok && j.doc.clips.every((c) => c.audio?.detached) && j.doc.sounds.length === 2);
t('J-cut: pictures do not move', j.ok && D.spans(j.doc).map((s) => [s.from, s.to].join('-')).join() === '0-10,10-20');
t('J-cut: the next sound starts 0.5 s early, in the edit and in its take', j.ok && row(j.doc, 'b').at === 9.5 && row(j.doc, 'b').start === 39.5 && row(j.doc, 'b').end === 50);
t('J-cut: the first sound ends 0.5 s early, so the voices never overlap', j.ok && row(j.doc, 'a').end === 19.5 && row(j.doc, 'a').at === 0);
t('J-cut: read back', j.ok && J.jlOf(j.doc, 'b').kind === 'j' && near(J.jlOf(j.doc, 'b').sec, 0.5));
t('J-cut: the row stays put when settled (kept with the moment it starts on)', j.ok && S.reanchor(j.doc).sounds.every((s, i) => s.at === j.doc.sounds[i].at));
const l = J.setJl(j.doc, 'b', 'l', 1, 100);
t('switching to an L-cut is the same call: first sound runs 1 s on, next starts 1 s late', l.ok && row(l.doc, 'a').end === 21 && row(l.doc, 'b').start === 41 && row(l.doc, 'b').at === 11 && J.jlOf(l.doc, 'b').kind === 'l');
t('L-cut: still two rows (no new ones)', l.ok && l.doc.sounds.length === 2);
const plain = J.clearJl(l.doc, 'b');
t('Plain: both sounds go back on their clips, no rows left', plain.ok && plain.doc.sounds.length === 0 && plain.doc.clips.every((c) => !c.audio));
const lim = J.jlLimit(d0, 'b', 'j', 100);
t('J is held to the clip before keeping some sound (just under 10 s, max 5 s offered)', near(lim, 5, 1e-6));
const short = base([{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 0.3, end: 5 }]);
t('J is held to the footage before the next clip (0.3 s, whole frames)', near(J.jlLimit(short, 'b', 'j', 100), 9 / 30));
const big = J.setJl(d0, 'b', 'j', 30, 100);
t('a too-big amount is held to the limit', big.ok && near(J.jlOf(big.doc, 'b').sec, 5, 1e-3));
const earlier = D.deleteRange(j.doc, 0, 2);
const moved = S.reanchor(earlier);
t('after cutting 2 s before the cut, the J-cut sound moves with its picture', near(row(moved, 'b').at, 7.5) && near(D.spans(moved)[1].from, 8));
t('a retimed clip cannot take one, with a reason', /normal speed/.test(J.jlBlocked(base([{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 30, speed: 2 }]), 'b') ?? ''));
t('the first clip has no cut before it', J.jlBlocked(d0, 'a') !== null && !J.setJl(d0, 'a', 'j', 1, 100).ok);
const gapDoc = base([{ id: 'a', start: 0, end: 10 }, { id: 'g', start: 10, end: 10, hold: 2, gap: true }, { id: 'b', start: 20, end: 30 }]);
t('a cut next to a gap cannot take one', J.jlBlocked(gapDoc, 'g') !== null && J.jlBlocked(gapDoc, 'b') !== null);
t('zero clears it', J.setJl(j.doc, 'b', 'j', 0, 100).ok && J.setJl(j.doc, 'b', 'j', 0, 100).doc.sounds.length === 0);

console.log(`\n${n - fail} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
