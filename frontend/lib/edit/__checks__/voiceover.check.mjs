// Run: node --experimental-strip-types lib/edit/__checks__/voiceover.check.mjs
// Voiceovers recorded in the editor (lib/edit/voiceover.ts): where a take
// goes (playhead or a selected range to replace), how the recorded file
// becomes a sound row (lead skipped, never past the plan or the edit, short
// fades, kind 'voice'), retakes in place, the replace switch, and the
// muting of the people under replacing takes (the same stretches and fade
// as the export's planAudio.ts quietRanges / quietExpr).
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const V = await import('../voiceover.ts');
const S = await import('../sounds.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); };
const near = (a, b, e = 1e-6) => typeof a === 'number' && Math.abs(a - b) < e;
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });
const CUT = doc([[0, 10], [20, 30]]); // 20 s edited
const take = (duration) => ({ src: '/api/setups/assets/0b0f8c8e-0000-4000-8000-000000000000.m4a', name: 'Voiceover 1', duration });

// Where a take goes.
const p = V.planTake(CUT, 4.2, null, false);
t('a take starts at the playhead and may run to the end of the edit', p.at === 4.2 && p.until === 20 && p.replace === false, p);
t('no room at the very end', 'problem' in V.planTake(CUT, 19.8, null, false));
t('the playhead past the end is held to the edit', 'problem' in V.planTake(CUT, 99, null, false));
t('replace needs a selection', 'problem' in V.planTake(CUT, 3, null, true));
const r = V.planTake(CUT, 3, { from: 12.5, to: 6 }, true);
t('replace records over the selected range (either drag direction)', r.at === 6 && r.until === 12.5 && r.replace, r);
t('a selection past the end is cut at the end', V.planTake(CUT, 0, { from: 18, to: 40 }, true).until === 20);
t('a selection shorter than a clip is refused', 'problem' in V.planTake(CUT, 0, { from: 5, to: 5.01 }, true));
const full = { ...CUT, sounds: Array.from({ length: S.MAX_SOUNDS }, (_, i) => ({ id: `x${i}`, src: 'https://a.b/c.mp3', name: 'x', at: 0, start: 0, end: 1, volume: 1 })) };
t('a full edit says so', 'problem' in V.planTake(full, 2, null, false));
t('a retake in a full edit is still allowed (it replaces a row)', !('problem' in V.planTake(full, 2, null, false, 'x0')));

// The take as a row.
const placed = V.placeTake(CUT, p, take(6.5), 0.08);
const s = placed.doc.sounds[0];
t('the take lands at its start with the lead skipped', s.at === 4.2 && s.start === 0.08 && near(s.end, 6.5) && s.kind === 'voice' && s.volume === 1 && s.duck === false, s);
t('it has short fades so it does not click', s.fadeIn === V.TAKE_FADE_SEC && s.fadeOut === V.TAKE_FADE_SEC);
t('a plain take does not mute the people', !('replace' in s));
const long = V.placeTake(CUT, r, take(9), 0.05).doc.sounds[0];
t('a replacing take stops at the end of the selection, however long it ran', long.at === 6 && near(long.end - long.start, 6.5) && long.replace === true, long);
t('never past the end of the edit', near(V.placeTake(CUT, V.planTake(CUT, 18, null, false), take(30)).doc.sounds[0].end, 2));
t('a lead that was mis-measured is capped', V.placeTake(CUT, p, take(6), 5).doc.sounds[0].start === V.MAX_LEAD_SEC);
t('a negative lead is treated as none', V.placeTake(CUT, p, take(6), -1).doc.sounds[0].start === 0);
t('nothing usable recorded: no row', V.placeTake(CUT, p, take(0.05), 0.04) === null);
t('names count the takes', V.takeName(placed.doc) === 'Voiceover 2' && V.takeName(CUT) === 'Voiceover 1');

// Retake: the new file in the old row.
const again = V.placeTake(placed.doc, V.retakePlan(placed.doc, s), { ...take(8), src: '/api/setups/assets/1b0f8c8e-0000-4000-8000-000000000000.m4a', name: 'Voiceover 2' }, 0.02, s.id);
const s2 = again.doc.sounds;
t('a retake replaces the last take in place (same id, same start, one row)', s2.length === 1 && s2[0].id === s.id && s2[0].at === 4.2 && s2[0].src.startsWith('/api/setups/assets/1b') && s2[0].name === 'Voiceover 1', s2);
t('a plain retake may run longer than the take it replaces', near(s2[0].end - s2[0].start, 7.98), s2[0]);
const rs = V.placeTake(CUT, r, take(9), 0.05);
const shortAgain = V.placeTake(rs.doc, V.retakePlan(rs.doc, rs.doc.sounds[0]), take(12), 0, rs.id).doc.sounds[0];
t('a replacing retake keeps to the same stretch', shortAgain.at === 6 && near(shortAgain.end - shortAgain.start, 6.5) && shortAgain.replace === true, shortAgain);

// Replace switch.
const on = V.setReplace(placed.doc, s.id, true);
t('replace can be turned on for a voiceover', on.sounds[0].replace === true && V.setReplace(on, s.id, true) === null);
t('and off again (the key goes away)', !('replace' in V.setReplace(on, s.id, false).sounds[0]));
const music = S.addSound(CUT, { src: 'https://a.b/m.mp3', name: 'Bed', duration: 30 }, 0);
t('only a voiceover can replace', V.setReplace(music.doc, music.id, true) === null);

// Where the people are muted (same as the export).
const two = { ...CUT, sounds: [
  { id: 'a', src: 'x', name: 'a', at: 2, start: 0, end: 3, volume: 1, kind: 'voice', replace: true },
  { id: 'b', src: 'x', name: 'b', at: 5, start: 0, end: 2, volume: 1, kind: 'voice', replace: true },
  { id: 'c', src: 'x', name: 'c', at: 10, start: 0, end: 2, volume: 1, kind: 'voice' },
  { id: 'd', src: 'x', name: 'd', at: 12, start: 0, end: 2, volume: 0, kind: 'voice', replace: true, unmuteTo: 1 },
  { id: 'e', src: 'x', name: 'e', at: 19, start: 0, end: 4, volume: 1, kind: 'voice', replace: true },
] };
const q = V.quietRanges(two);
t('quiet stretches: replacing takes only, touching ones merged, a muted take mutes nothing, cut at the end', JSON.stringify(q) === JSON.stringify([{ from: 2, to: 7 }, { from: 19, to: 20 }]), q);
t('the people are full volume outside', V.peopleGainAt(q, 1) === 1 && V.peopleGainAt(q, 8) === 1);
t('and silent inside', V.peopleGainAt(q, 4) === 0);
t('fading over 20 ms at each edge (the export\'s expression)', near(V.peopleGainAt(q, 2.01), 0.5) && near(V.peopleGainAt(q, 6.99), 0.5) && V.peopleGainAt(q, 2.02) === 0);

// Lining the take up with the picture.
t('lead: recorder start to picture start, plus the mic\'s delay', near(V.leadOf(1000, 1084, 0.01), 0.094));
t('lead never negative, never huge', V.leadOf(1000, 900) === 0 && V.leadOf(0, 99999) === V.MAX_LEAD_SEC);
t('an absurd mic latency is held to 200 ms', near(V.leadOf(0, 0, 3), 0.2) && V.leadOf(0, 0, Number.NaN) === 0);

console.log(fail ? `\n${fail} failed` : '\nALL PASS');
process.exit(fail ? 1 : 0);
