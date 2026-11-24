// Run: node --experimental-strip-types lib/edit/__checks__/clip-audio.check.mjs
// A clip's own sound (lib/edit/clipAudio.ts, curve in clipGain.ts): volume and fades kept
// through split, delete, restore and transcript cuts; defaults never stored; the level curve;
// detach into a row (clip silent, row in the same place with the clip's volume and fades),
// put back (also after a split), the row following its picture through earlier cuts and
// staying put when its own picture is cut away; trimming it inside its own source.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const A = await import('../clipAudio.ts');
const G = await import('../clipGain.ts');
const D = await import('../doc.ts');
const S = await import('../sounds.ts');
const T = await import('../text.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); };
const near = (a, b, e = 1e-6) => typeof a === 'number' && Math.abs(a - b) < e;
const base = (clips, sounds = []) => ({ v: 1, format: 'landscape', clips, people: {}, layouts: [], overlays: [], sounds, captions: {}, audio: { loudness: '-16' } });

// ---- settings
const d0 = base([{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 30 }]);
t('volume 100% is not stored (an untouched clip has no audio key)', A.setClipVolume(d0, 'a', 1) === null);
const d1 = A.setClipVolume(d0, 'a', 0.5);
t('volume stored', d1.clips[0].audio?.volume === 0.5 && d1.clips[1].audio === undefined);
t('back to 100% removes the key again', !('audio' in A.setClipVolume(d1, 'a', 1).clips[0]));
t('volume held to 0..200%', A.setClipVolume(d0, 'a', 7).clips[0].audio.volume === 2 && A.setClipVolume(d0, 'a', -1).clips[0].audio.volume === 0);
const d2 = A.setClipFade(A.setClipFade(d1, 'a', 'in', 8), 'a', 'out', 8);
t('fades together never longer than the clip', d2.clips[0].audio.fadeIn === 8 && d2.clips[0].audio.fadeOut === 2, d2.clips[0].audio);

// ---- kept through edits
const sp = D.splitAt(d2, 4);
t('split: both halves keep the volume, the fade in stays first, the fade out second', sp.clips[0].audio.volume === 0.5 && sp.clips[0].audio.fadeIn === 8 && !('fadeOut' in sp.clips[0].audio) && sp.clips[1].audio.fadeOut === 2 && !('fadeIn' in sp.clips[1].audio), sp.clips.slice(0, 2));
const back = D.restoreSection(D.deleteRange(sp, 4, 5), 4, 5);
t('a cut put back joins the two halves into one clip with the fade in and fade out', back.clips.length === 2 && back.clips[0].audio.fadeIn === 8 && back.clips[0].audio.fadeOut === 2 && back.clips[0].end === 10, back.clips[0]);
const del = D.deleteRange(d2, 3, 5);
t('delete inside a clip: head and tail keep their own fades', del.clips[0].audio.fadeIn === 8 && !('fadeOut' in del.clips[0].audio) && del.clips[1].audio.fadeOut === 2, del.clips.slice(0, 2));
const cut = T.cutSource(d2, 3, 5);
t('transcript cut: the same', cut.clips[0].audio.fadeIn === 8 && cut.clips[1].audio.fadeOut === 2 && cut.clips[1].audio.volume === 0.5);
t('an old edit split or cut has no audio key anywhere', D.splitAt(d0, 4).clips.every((c) => !('audio' in c)) && D.deleteRange(d0, 3, 5).clips.every((c) => !('audio' in c)) && T.cutSource(d0, 3, 5).clips.every((c) => !('audio' in c)));

// ---- curve
t('no clip changes its sound: no curve', A.clipCurve(d0).length === 0);
const c = A.clipCurve(A.setClipFade(d1, 'a', 'in', 2));
t('curve: fade in to 50% then a 20 ms step up to 100% at the cut', near(G.gainOn(c, 1), 0.25) && near(G.gainOn(c, 5), 0.5) && near(G.gainOn(c, 10), 0.75) && near(G.gainOn(c, 10.01), 1));

// ---- detach and put back
const dd = A.detachSound(A.setClipFade(d1, 'b', 'out', 1), 'b');
const row = dd.doc.sounds[0];
t('detach: a row with the take\'s range, in the same place, with the clip\'s volume and fades', row.src === D.TAKE_SOUND && row.start === 20 && row.end === 30 && row.at === 10 && row.volume === 1 && row.fadeOut === 1 && row.clip === 'b' && row.anchor === 20, row);
t('detach: the clip plays its picture only', JSON.stringify(dd.doc.clips[1].audio) === '{"detached":true}' && near(G.gainOn(A.clipCurve(dd.doc), 15), 0));
t('detach twice: nothing', A.detachSound(dd.doc, 'b') === null);
t('a detached row is heard as a take sound, not an added sound', A.heardTakeSounds(dd.doc).length === 1 && S.heardSounds(dd.doc).length === 0);
const ra = A.reattachSound(dd.doc, row.id);
t('put back: row gone, the clip heard again with the row\'s fade', ra.sounds.length === 0 && ra.clips[1].audio?.fadeOut === 1 && !ra.clips[1].audio.detached, ra.clips[1]);
const split = D.splitAt(dd.doc, 15);
const ra2 = A.reattachSound(split, row.id);
t('put back after the clip was split: both pieces heard again', ra2.clips.every((x) => !x.audio?.detached), ra2.clips);
const gone = { ...dd.doc, sounds: [] };
t('row deleted: the clip stays silent, and can be heard again from the clip', gone.clips[1].audio.detached && !A.reattachSound(gone, 'b').clips[1].audio);

// ---- following the picture
const earlier = S.reanchor(D.deleteRange(dd.doc, 2, 4));
t('a cut earlier in the edit moves the row with its picture (sync kept)', earlier.sounds[0].at === 8, earlier.sounds[0].at);
const away = S.reanchor(D.removeClip(dd.doc, 'b'));
t('its picture cut away: the row stays where it was and is not parked', away.sounds[0].at === 10 && !S.isParked(away, away.sounds[0]));
const moved = S.moveSound(dd.doc, row.id, 11);
t('moved 1 s later: plays 1 s later, same source range', moved.sounds[0].at === 11 && moved.sounds[0].start === 20);
const longer = S.trimSound(dd.doc, row.id, 'end', 25, 60);
t('its end can run past the picture into the take (an L cut)', longer.sounds[0].end === 35, longer.sounds[0]);
const added = base([{ id: 'x', start: 100005, end: 100010 }], [{ id: 'r', src: 'take', name: 'r', at: 6, start: 100002, end: 100004, volume: 1 }]);
t('its start never goes before its own source', S.trimSound(added, 'r', 'start', 0, 100100).sounds[0].start === 100000);
t('unmuting a detached row comes back at 100%', S.setMuted(S.setMuted(dd.doc, row.id, true), row.id, false).sounds[0].volume === 1);

console.log(fail ? `\n${fail} failed` : '\nALL PASS');
process.exit(fail ? 1 : 0);
