// Run: node --experimental-strip-types lib/edit/__checks__/clip-copy.check.mjs
// Copy, paste and duplicate clips as repeats (lib/edit/clipCopy.ts) and what a repeat means to the
// rest of the editor: removed sections, where a moment plays, transcript cuts and restores, sounds kept
// with a moment, trimming, and a repeat taking over when its original goes (doc.ts settleRepeats).
// Lift: a clip (or a stretch) leaves a gap of its length, gaps merge, Delete closes one, and the
// edit always keeps a part of the take.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const C = await import('../clipCopy.ts');
const T = await import('../text.ts');
const S = await import('../sounds.ts');
const A = await import('../clipAudio.ts');
let fail = 0;
let n = 0;
const t = (name, ok, extra = '') => { n++; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); };
const near = (a, b, e = 1e-6) => typeof a === 'number' && Math.abs(a - b) < e;
const base = (clips, more = {}) => ({ v: 1, format: 'landscape', clips, people: {}, layouts: [], overlays: [], sounds: [], captions: {}, audio: { loudness: '-16' }, ...more });
const ids = (d) => d.clips.map((c) => c.id).join();

// ---- copy and paste
const d0 = base([{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 30 }, { id: 'c', start: 40, end: 50 }]);
const copied = C.copyClips(d0, ['c', 'a']);
t('copy takes the clips in play order', copied.map((c) => c.id).join() === 'a,c');
const onCut = C.pasteClips(d0, copied, 10);
t('paste on a cut goes between its clips', onCut.ok && onCut.doc.clips.length === 5 && onCut.doc.clips[0].id === 'a' && onCut.doc.clips[3].id === 'b');
t('pasted clips are repeats with new ids, same stretch', onCut.ok && onCut.doc.clips[1].repeat === true && onCut.doc.clips[1].start === 0 && onCut.doc.clips[2].start === 40 && !['a', 'c'].includes(onCut.doc.clips[1].id));
t('paste returns the new ids (to select them)', onCut.ok && onCut.ids.join() === onCut.doc.clips.slice(1, 3).map((c) => c.id).join());
t('what follows moves later by the pasted length', onCut.ok && near(D.totalLength(onCut.doc), 50));
const inside = C.pasteClips(d0, [copied[0]], 15);
t('paste inside a clip splits it there', inside.ok && inside.doc.clips.length === 5 && inside.doc.clips[1].end === 25 && inside.doc.clips[2].repeat && inside.doc.clips[3].start === 25);
const atEnd = C.pasteClips(d0, [copied[0]], 30);
t('paste at the end goes last', atEnd.ok && atEnd.doc.clips[3].repeat && atEnd.doc.clips.length === 4);
const dup = C.duplicateClips(d0, ['b', 'a']);
t('duplicate puts copies right after the last picked clip, in play order', dup.ok && ids(dup.doc).startsWith('a,b,') && dup.doc.clips[2].start === 0 && dup.doc.clips[3].start === 20 && dup.doc.clips[4].id === 'c');
const det = A.detachSound(d0, 'a');
const dupDet = C.duplicateClips(det.doc, ['a']);
t('a copy of a detached clip plays its own sound (the row stays with the original)', dupDet.ok && dupDet.doc.clips[1].audio === undefined && dupDet.doc.sounds.length === 1);
const freeze = base([{ id: 'a', start: 0, end: 10 }, { id: 'f', start: 5, end: 5, hold: 3 }]);
const dupF = C.duplicateClips(freeze, ['f']);
t('a freeze frame copy is a freeze frame (no repeat flag: it covers no stretch)', dupF.ok && dupF.doc.clips[2].hold === 3 && dupF.doc.clips[2].repeat === undefined);

// ---- what a repeat means elsewhere
const r = onCut.doc;
t('removed sections are the same as before the paste (a repeat keeps nothing)', JSON.stringify(D.removedSections(r, 60).map((x) => [x.start, x.end])) === JSON.stringify(D.removedSections(d0, 60).map((x) => [x.start, x.end])));
t('a moment plays where its original is (source 5 at 5, not in the repeat)', D.sourceToEdited(r, 5) === 5);
const words = [{ start: 2, end: 2.5, text: 'hello' }, { start: 6, end: 6.5, text: 'there' }];
const cut = T.deleteWords(r, words, 0, 0);
t('deleting words cuts the original, never the repeat', cut && cut.clips.find((c) => c.repeat && c.start === 0)?.end === 10 && !cut.clips.some((c) => !c.repeat && c.start <= 2.2 && c.end >= 2.2));
const map = T.mapWords(words, r);
t('the transcript reads the original instance (word 1 at 6 s)', near(map.edited[1], 6, 1e-3));
const tb = D.trimBounds(r, r.clips[1].id, 'end', 60);
t('a repeat may be trimmed over footage another clip shows', tb && tb.max >= 20);
const tbA = D.trimBounds(r, 'a', 'end', 60);
t('an original is still walled by the next original, not by a repeat', tbA && tbA.max === 20);
const snd = { id: 's', src: '/api/setups/assets/x.mp3', name: 'x', at: 0, start: 0, end: 1, volume: 1, anchor: 42 };
t('a sound kept with a moment follows the original (source 42 moves from 22 to 42 after the paste)', S.reanchor({ ...r, sounds: [snd] }).sounds[0].at === 42);

// ---- a repeat takes over when its original goes
const gone = D.removeClip(r, 'a');
const settled = D.settleRepeats(gone);
t('removing the original leaves the repeat flagged until settled', gone.clips.some((c) => c.repeat && c.start === 0));
t('settled: the repeat becomes the clip that keeps the stretch', !settled.clips.find((c) => c.start === 0).repeat && settled.clips.find((c) => c.start === 40).repeat === true);
t('settle changes nothing when every repeat still has its original', D.settleRepeats(r) === r);

// ---- lift
const L = C.liftClips(d0, ['b']);
t('lift leaves a gap as long as the clip; the edit keeps its length', L.ok && near(D.totalLength(L.doc), 30) && D.isGap(L.doc.clips[1]) && L.doc.clips[1].hold === 10);
t('the gap is selected afterwards', L.ok && L.ids[0] === L.doc.clips[1].id);
t('the lifted stretch is a removed section again (restorable)', L.ok && D.removedSections(L.doc, 60).some((x) => x.start === 10 && x.end === 40));
t('nothing after a gap moves (clip c still starts at 20 s)', L.ok && D.spans(L.doc)[2].from === 20);
const L2 = C.liftClips(L.doc, ['c']);
t('gaps next to each other become one', L2.ok && L2.doc.clips.length === 2 && L2.doc.clips[1].hold === 20);
t('lifting every clip is refused', !C.liftClips(d0, ['a', 'b', 'c']).ok);
t('lifting a gap is refused with a hint', !C.liftClips(L.doc, [L.doc.clips[1].id]).ok);
const closed = D.removeClip(L.doc, L.doc.clips[1].id);
t('deleting a gap closes it up', closed && near(D.totalLength(closed), 20) && closed.clips.length === 2);
t('a doc of a gap and one clip cannot lose that clip', D.removeClip(L2.doc, 'a') === null);
const LR = C.liftRange(d0, 5, 25);
t('lift a stretch: same length, a 20 s gap in its place', LR.ok && near(D.totalLength(LR.doc), 30) && LR.doc.clips.filter(D.isGap).length === 1 && LR.doc.clips.find(D.isGap).hold === 20 && D.spans(LR.doc).find((s) => D.isGap(s.clip)).from === 5);
const longClip = base([{ id: 'a', start: 0, end: 200 }, { id: 'b', start: 300, end: 310 }]);
const LL = C.liftClips(longClip, ['a']);
t('a gap may be longer than a freeze frame (200 s kept)', LL.ok && LL.doc.clips[0].hold === 200);
t('a gap is not "kept" take time and shows no words', LL.ok && !D.ownsTake(LL.doc.clips[0]) && D.sourceToEdited(LL.doc, 0) === null);
t('a gap can be shortened by its hold', D.setHold(L.doc, L.doc.clips[1].id, 4)?.clips[1].hold === 4);

console.log(`\n${n - fail} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
