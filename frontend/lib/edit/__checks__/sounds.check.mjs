// Run: node --experimental-strip-types lib/edit/__checks__/sounds.check.mjs
// Music and effects in an edit (lib/edit/sounds.ts): placing with defaults,
// moving, trimming either end inside the file, splitting, looping to fill,
// fades and their envelope, mute, ducking defaults, intro and outro, and
// sounds kept with a moment of the take following it through cuts.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const S = await import('../sounds.ts');
const D = await import('../doc.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => typeof a === 'number' && Math.abs(a - b) < e;
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });
const MUSIC = { src: '/api/setups/assets/m.mp3', name: 'Bed', duration: 30 };
const DING = { src: '/api/setups/assets/d.wav', name: 'Ding', duration: 1.2 };
const WHOLE = doc([[0, 100]]);
const CUT = doc([[0, 10], [20, 30], [50, 60]]);

// Placing
const m = S.addSound(WHOLE, MUSIC, 12);
const ms = m.doc.sounds[0];
t('music lands at the playhead with the research defaults (15%, lowered under speech, short fades)', ms.at === 12 && ms.volume === 0.15 && ms.duck === true && ms.kind === 'music' && ms.fadeIn === 1 && ms.fadeOut === 2 && ms.start === 0 && ms.end === 30);
const d = S.addSound(WHOLE, DING, 5);
const ds = d.doc.sounds[0];
t('an effect lands at full volume, not lowered, no fades', ds.volume === 1 && !ds.duck && ds.kind === 'effect' && ds.fadeIn === 0 && ds.fadeOut === 0);
t('a new sound stops where the edit ends', S.addSound(doc([[0, 10]]), MUSIC, 4).doc.sounds[0].end === 6);
t('a sound is never placed past the end', S.addSound(WHOLE, DING, 250).doc.sounds[0].at < 100);
const full = { ...WHOLE, sounds: Array.from({ length: 50 }, (_, i) => ({ ...ds, id: `x${i}` })) };
t('no more than 50 sounds', S.addSound(full, DING, 1) === null);

// Moving and trimming
t('move keeps it inside the edit', S.moveSound(m.doc, ms.id, -4).sounds[0].at === 0 && S.moveSound(m.doc, ms.id, 40).sounds[0].at === 40);
const ts = S.trimSound(m.doc, ms.id, 'start', 15, 30).sounds[0];
t('trimming the start moves the start in the file with it; the rest stays put', ts.at === 15 && ts.start === 3 && ts.end === 30 && near(S.soundEnd(ts), 42));
t('the start cannot be pulled before the file begins', S.trimSound(m.doc, ms.id, 'start', 2, 30) === null);
const late = S.trimSound(S.trimSound(m.doc, ms.id, 'start', 15, 30), ms.id, 'start', 2, 30).sounds[0];
t('pulling a trimmed start back stops at the file start', late.start === 0 && late.at === 12);
const te = S.trimSound(m.doc, ms.id, 'end', 30, 30).sounds[0];
t('trimming the end shortens it', te.end === 18 && te.at === 12);
const te2 = S.trimSound(m.doc, ms.id, 'end', 99, 30);
t('the end cannot pass the end of the file', te2 === null || te2.sounds[0].end === 30);
const tiny = S.trimSound(m.doc, ms.id, 'end', 12.001, 30).sounds[0];
t('a trim keeps at least the shortest length, and fades shrink to fit', near(tiny.end - tiny.start, D.MIN_CLIP_SEC) && tiny.fadeIn + tiny.fadeOut <= tiny.end - tiny.start + 1e-9);

// Split, copy, delete
const sp = S.splitSound(m.doc, ms.id, 20);
const [a, b] = sp.doc.sounds;
t('split makes two that play the same file back to back', a.end === 8 && b.at === 20 && b.start === 8 && b.end === 30 && a.fadeOut === 0 && b.fadeIn === 0 && a.fadeIn === 1 && b.fadeOut === 2);
t('split outside the sound does nothing', S.splitSound(m.doc, ms.id, 5) === null && S.splitSound(m.doc, ms.id, 12.01) === null);
const cp = S.copySound(m.doc, ms);
t('duplicate lands right after it', cp.doc.sounds[1].at === 42 && cp.doc.sounds[1].id !== ms.id);
t('delete removes it', S.removeSound(m.doc, ms.id).sounds.length === 0);

// Volume, mute, fades, ducking
t('volume is held to 0..2', S.setVolume(m.doc, ms.id, 5).sounds[0].volume === 2 && S.setVolume(m.doc, ms.id, -1).sounds[0].volume === 0);
const mu = S.setMuted(m.doc, ms.id, true).sounds[0];
t('mute sets volume 0 and remembers the volume', mu.volume === 0 && mu.unmuteTo === 0.15 && S.isMuted(mu));
const un = S.setMuted({ ...m.doc, sounds: [mu] }, ms.id, false).sounds[0];
t('unmute brings the volume back', un.volume === 0.15 && un.unmuteTo === undefined);
t('fades never overlap past the sound', S.setFade(m.doc, ms.id, 'in', 40).sounds[0].fadeIn === 28 && S.setFade(m.doc, ms.id, 'out', 29.5).sounds[0].fadeOut === 29);
t('ducking switches', S.setDuck(m.doc, ms.id, false).sounds[0].duck === false);
const env = { ...ms, fadeIn: 2, fadeOut: 4, volume: 0.5 };
t('the gain envelope is linear fades times the volume', near(S.gainAt(env, 0), 0) && near(S.gainAt(env, 1), 0.25) && near(S.gainAt(env, 10), 0.5) && near(S.gainAt(env, 28), 0.25) && near(S.gainAt(env, 30), 0) && S.gainAt(env, 31) === 0);

// Loop to fill
const bed = S.addSound(WHOLE, { ...MUSIC, duration: 10 }, 0, 'music');
const lp = S.loopUntil(bed.doc, bed.id, 35);
const ls = lp.doc.sounds;
t('loop repeats the sound back to back up to the goal', lp.count === 3 && ls.length === 4 && ls[1].at === 10 && ls[2].at === 20 && ls[3].at === 30 && near(S.soundEnd(ls[3]), 35));
t('loop keeps the fade in on the first and the fade out on the last only', ls[0].fadeIn === 1 && ls[0].fadeOut === 0 && ls[1].fadeIn === 0 && ls[1].fadeOut === 0 && ls[3].fadeOut === 2);
t('loop never runs past the end of the edit', near(S.soundEnd(S.loopUntil(bed.doc, bed.id, 500).doc.sounds.at(-1)), 100));
const short = S.addSound(doc([[0, 1000]]), { ...DING, duration: 2 }, 0);
t('a loop that would need more than 50 sounds says so', S.loopUntil(short.doc, short.id, 900).tooMany === 449);
t('loop that would not repeat does nothing', S.loopUntil(bed.doc, bed.id, 10.01) === null);

// Intro and outro
const intro = S.addBookend(WHOLE, MUSIC, 'intro').doc.sounds[0];
t('intro starts at 0 and fades into the speech', intro.at === 0 && intro.start === 0 && intro.end === 20 && intro.fadeOut === 3 && intro.fadeIn === 0 && intro.duck);
const outro = S.addBookend(WHOLE, MUSIC, 'outro').doc.sounds[0];
t('outro ends at the end of the edit on the end of its file, fading in', near(S.soundEnd(outro), 100) && outro.end === 30 && outro.start === 10 && outro.fadeIn === 3);
const shortEdit = S.addBookend(doc([[0, 12]]), MUSIC, 'outro').doc.sounds[0];
t('on a short edit an outro takes its last third at most', near(shortEdit.at, 8) && near(S.soundEnd(shortEdit), 12) && shortEdit.end === 30);
const tinyEdit = S.addBookend(doc([[0, 2]]), MUSIC, 'intro').doc.sounds[0];
t('an intro never runs past a very short edit', tinyEdit.at === 0 && near(S.soundEnd(tinyEdit), 2));

// Kept with a moment of the take
const fx = S.addSound(CUT, DING, 15);
const kept = S.setAnchored(fx.doc, fx.id, true);
t('keeping with the moment notes the take time under its start', kept.sounds[0].anchor === 25);
const cutEarlier = D.deleteRange(kept, 2, 4);
t('a cut earlier moves it with its content', near(S.reanchor(cutEarlier).sounds[0].at, 13));
const cutOver = D.deleteRange(kept, 14, 16);
const parked = S.reanchor(cutOver);
t('a cut over its moment silences it (parked at the end, which the export leaves out)', near(parked.sounds[0].at, D.totalLength(cutOver)) && S.isParked(parked, parked.sounds[0]) && S.heardSounds(parked).length === 0);
const back = S.reanchor(D.restoreSection(cutOver, 24, 26) ?? cutOver);
t('bringing the cut back brings it back', near(back.sounds[0].at, 15) || back.sounds[0].at < D.totalLength(back));
t('a free sound stays on the edit time through cuts', S.reanchor(D.deleteRange(fx.doc, 2, 4)).sounds[0].at === 15);
t('reanchor returns the same document when nothing moved', S.reanchor(CUT) === CUT && S.reanchor(kept) === kept);
t('moving a kept sound takes the new moment', S.moveSound(kept, fx.id, 5).sounds[0].anchor === 5);
process.exit(fail ? 1 : 0);
