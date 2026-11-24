// Run: node --experimental-strip-types lib/edit/__checks__/trim.check.mjs
// Advanced trims (lib/edit/trim.ts): roll a cut, slip a clip, slide a clip, ripple an edge, trim to the
// playhead with and without ripple, extend an edit and nudge a cut by a frame. Bounds, the play-once rule,
// speed, reverse and freeze clips, added sources, transitions at the cut, overlays, layouts and anchored
// sounds following, and the trim session's one undo step.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const R = await import('../trim.ts');
const D = await import('../doc.ts');
const S = await import('../sounds.ts');
const O = await import('../overlays.ts');
const TR = await import('../transitions.ts');
const SE = await import('../trimSession.ts');
const K = await import('../keymap.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => typeof a === 'number' && Math.abs(a - b) < e;
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map((c, i) => (Array.isArray(c) ? { id: `k${i}`, start: c[0], end: c[1] } : { id: `k${i}`, ...c })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });
const shape = (d) => d.clips.map((c) => (c.hold !== undefined ? `F${c.start}x${c.hold}` : `${c.start}-${c.end}`)).join(' ');
const DUR = 100;
/** No two clips show the same moment of the take. */
const once = (d) => { const c = d.clips.filter((x) => x.hold === undefined).sort((a, b) => a.start - b.start); return c.every((x, i) => i === 0 || c[i - 1].end <= x.start + 0.0005); };

// The take is 100 s. CUT keeps 0-10, 20-30, 50-60 (gaps between, so footage to spare); SPLIT is one shot split at 10.
const CUT = doc([[0, 10], [20, 30], [50, 60]]);
const SPLIT = doc([[0, 10], [10, 20]]);

// Roll
const r1 = R.rollCut(CUT, 1, 2, DUR);
t('roll later: the clip before grows, the one after shrinks, by the same amount', shape(r1.doc) === '0-12 22-30 50-60' && r1.moved === 2);
t('roll keeps the length of the edit', D.totalLength(r1.doc) === D.totalLength(CUT));
t('roll keeps the clip ids', r1.doc.clips.map((c) => c.id).join() === 'k0,k1,k2');
const r2 = R.rollCut(CUT, 1, -3, DUR);
t('roll earlier', shape(r2.doc) === '0-7 17-30 50-60' && D.totalLength(r2.doc) === 30);
const rs = R.rollCut(SPLIT, 1, 4, DUR);
t('roll at a split of one shot moves the split point (both edges in the same source)', shape(rs.doc) === '0-14 14-20' && once(rs.doc));
const far = R.rollCut(CUT, 1, 50, DUR);
t('roll stops where the clip after it would be too short', shape(far.doc) === '0-19.95 29.95-30 50-60' && near(far.moved, 9.95));
const intoNext = R.rollCut(doc([[0, 10], [40, 50], [12, 20]]), 1, 5, DUR);
t('roll never grows a clip over footage another clip shows (play once)', intoNext && shape(intoNext.doc) === '0-12 42-50 12-20' && once(intoNext.doc));
t('roll before the take start is held', shape(R.rollCut(doc([[0, 10], [20, 30]]), 1, -20, DUR).doc) === '0-0.05 10.05-30');
t('roll with nothing to move answers null', R.rollCut(CUT, 0, 1, DUR) === null && R.rollCut(CUT, 3, 1, DUR) === null && R.rollCut(CUT, 1, 0, DUR) === null);
const lim = R.rollLimits(CUT, 1, DUR);
t('roll limits each way', near(lim.min, -9.95) && near(lim.max, 9.95));
const full = doc([[0, 50], [50, 100]]);
t('roll at a split of the whole take can go both ways', near(R.rollLimits(full, 1, DUR).max, 49.95) && near(R.rollLimits(full, 1, DUR).min, -49.95));

// Roll with speed, reverse and freeze
const fast = doc([{ start: 0, end: 10, speed: 2 }, [20, 30]]);
const rf = R.rollCut(fast, 1, 1, DUR);
t('roll: a 2x clip moves its source edge twice as far', shape(rf.doc) === '0-12 21-30' && near(D.totalLength(rf.doc), D.totalLength(fast)));
const fastSplit = doc([{ start: 0, end: 10, speed: 2 }, [10, 20]]);
t('roll later between a 2x clip and the 1x rest of the shot would show moments twice: refused', R.rollCut(fastSplit, 1, 1, DUR) === null);
t('the same roll earlier is fine (a part of the take is left out)', shape(R.rollCut(fastSplit, 1, -1, DUR).doc) === '0-8 9-20');
const rev = doc([[0, 10], { start: 20, end: 30, reverse: true }]);
const rr = R.rollCut(rev, 1, 2, DUR);
t('roll into a reversed clip shortens its source end (its timeline start)', shape(rr.doc) === '0-12 20-28' && near(D.totalLength(rr.doc), 20));
const frz = doc([[0, 10], { start: 10, end: 10, hold: 3 }, [20, 30]]);
const rz = R.rollCut(frz, 1, 1, DUR);
t('roll into a freeze frame shortens its hold', shape(rz.doc) === '0-11 F10x2 20-30' && near(D.totalLength(rz.doc), 23));
t('a freeze frame holds at least 0.1 s', near(R.rollCut(frz, 1, 9, DUR).moved, 2.9));
const rz2 = R.rollCut(frz, 2, -1, DUR);
t('roll out of a freeze frame grows its hold', shape(rz2.doc) === '0-10 F10x2 19-30');

// Roll with a transition at the cut and things anchored to the take
const withT = { ...CUT, transitions: [{ clip: 'k1', kind: 'dissolve', dur: 1 }] };
const rt = R.rollCut(withT, 1, 2, DUR).doc;
const pl = TR.placeTransitions(rt, D.rangesOf(rt, DUR));
t('the transition stays on the rolled cut, at its new place', rt.transitions[0].clip === 'k1' && pl.length === 1 && near(pl[0].at, 12) && near(pl[0].aEnd, 12) && near(pl[0].bStart, 22));
const anchored = { ...CUT, sounds: [{ id: 's1', src: '/a.wav', name: 'Ding', at: 15, start: 0, end: 1, volume: 1, kind: 'effect', anchor: 25 }], overlays: [{ id: 'o1', start: 24, end: 28, layer: { id: 'o1', kind: 'text', name: 'T', visible: true } }] };
const ra = S.reanchor(R.rollCut(anchored, 1, 2, DUR).doc);
t('a roll moves nothing outside the cut: an anchored sound in the clip after stays in place', near(ra.sounds[0].at, 15));
const ra2 = S.reanchor(R.slideClip(anchored, 'k1', 2, DUR).doc);
t('a slid clip takes the sound kept with its moment along', near(ra2.sounds[0].at, 17));
t('an overlay on a moment of the take stays with it', O.overlaysAt(anchored, 15).length === 1 && O.overlaysAt(ra2, 15).length === 0 && O.overlaysAt(ra2, 17).length === 1);
const lay = { ...CUT, layouts: [{ id: 'l0', at: 0, kind: 'grid' }, { id: 'l1', at: 25, kind: 'solo' }] };
const rl = R.slideClip(lay, 'k1', 2, DUR).doc;
t('a layout section on source time stays with its moment', D.layoutAt(rl, D.editedToSource(rl, 16.5)).kind === 'grid' && D.layoutAt(rl, D.editedToSource(rl, 17.5)).kind === 'solo');

// Added sources: a clip never leaves its own source
const two = doc([[0, 10], [100000, 100005]], { sources: [{ id: 'f1', at: 100000, dur: 8 }] });
t('roll between two sources: each stays inside its own source', R.rollCut(two, 1, -1, DUR) === null && shape(R.rollCut(two, 1, 1, DUR).doc) === '0-11 100001-100005');
const twoB = doc([[0, 10], [100002, 100005]], { sources: [{ id: 'f1', at: 100000, dur: 8 }] });
t('roll earlier into an added file stops at the file start', shape(R.rollCut(twoB, 1, -5, DUR).doc) === '0-8 100000-100005');
t('roll later stops at the end of the take', shape(R.rollCut(doc([[90, 98], [0, 10]]), 1, 5, DUR).doc) === '90-100 2-10');

// Slip
const sl = R.slipClip(CUT, 'k1', 3, DUR);
t('slip shows later footage; place and length stay', shape(sl.doc) === '0-10 23-33 50-60' && D.totalLength(sl.doc) === 30);
t('slip is held by the clips on each side in the take (play once)', shape(R.slipClip(CUT, 'k1', 50, DUR).doc) === '0-10 40-50 50-60' && shape(R.slipClip(CUT, 'k1', -50, DUR).doc) === '0-10 10-20 50-60');
t('slip at a split has nothing to give that way', R.slipClip(SPLIT, 'k1', -1, DUR) === null && shape(R.slipClip(SPLIT, 'k1', 1, DUR).doc) === '0-10 11-21');
t('slip stops at the end of the take', shape(R.slipClip(CUT, 'k2', 80, DUR).doc) === '0-10 20-30 90-100');
const sll = R.slipLimits(CUT, 'k1', DUR);
t('slip limits', near(sll.min, -10) && near(sll.max, 20));
t('slip a freeze frame: it holds another moment', shape(R.slipClip(frz, 'k1', 4, DUR).doc) === '0-10 F14x3 20-30');
const fastSlip = R.slipClip(doc([{ start: 20, end: 30, speed: 2 }]), 'k0', 2, DUR);
t('slip a 2x clip: length in the edit stays', near(D.totalLength(fastSlip.doc), 5) && shape(fastSlip.doc) === '22-32');
t('a drag right on a plain clip shows earlier footage; on a reversed clip later', R.slipFromDrag({ start: 0, end: 1 }, 1) === -1 && R.slipFromDrag({ start: 0, end: 1, reverse: true, speed: 2 }, 1) === 2);
const slipT = R.slipClip(withT, 'k1', 3, DUR).doc;
t('a slipped clip keeps its transition and its id', slipT.transitions[0].clip === 'k1' && TR.placeTransitions(slipT, D.rangesOf(slipT, DUR))[0].bStart === 23);
const audioKeys = { ...CUT, clips: CUT.clips.map((c) => (c.id === 'k1' ? { ...c, audio: { fadeIn: 0.5, volume: 0.8 } } : c)) };
t('a slipped clip keeps its fades and volume', JSON.stringify(R.slipClip(audioKeys, 'k1', 2, DUR).doc.clips[1].audio) === JSON.stringify({ fadeIn: 0.5, volume: 0.8 }));

// Slide
const sd = R.slideClip(CUT, 'k1', 2, DUR);
t('slide later: the clip before grows, the one after shrinks, the clip shows the same footage', shape(sd.doc) === '0-12 20-30 52-60' && D.totalLength(sd.doc) === 30);
t('slide is limited by the shorter neighbour', near(R.slideClip(CUT, 'k1', 50, DUR).moved, 9.95) && near(R.slideClip(CUT, 'k1', -50, DUR).moved, -9.95));
t('slide needs a clip on each side', R.slideClip(CUT, 'k0', 1, DUR) === null && R.slideClip(CUT, 'k2', 1, DUR) === null);
const sdl = R.slideLimits(CUT, 'k1', DUR);
t('slide limits', near(sdl.min, -9.95) && near(sdl.max, 9.95));
const contig = doc([[0, 10], [10, 20], [20, 30]]);
t('slide between pieces of one shot would show moments twice: refused', R.slideClip(contig, 'k1', 1, DUR) === null && R.slideClip(contig, 'k1', -1, DUR) === null);
const slT = { ...CUT, transitions: [{ clip: 'k1', kind: 'dissolve', dur: 1 }, { clip: 'k2', kind: 'black', dur: 0.5 }] };
const slTp = TR.placeTransitions(R.slideClip(slT, 'k1', 2, DUR).doc, D.rangesOf(CUT, DUR));
t('both transitions of a slid clip move with it', slTp.length === 2 && near(slTp[0].at, 12) && near(slTp[1].at, 22));

// Ripple edges
const re = R.rippleEdge(CUT, 'k1', 'end', -2, DUR);
t('ripple the end earlier: the edit gets shorter, what follows moves up', shape(re.doc) === '0-10 20-28 50-60' && D.totalLength(re.doc) === 28);
t('ripple the start later trims the head', shape(R.rippleEdge(CUT, 'k1', 'start', 2, DUR).doc) === '0-10 22-30 50-60');
t('ripple the end later stops at the next clip in the take', shape(R.rippleEdge(CUT, 'k0', 'end', 50, DUR).doc) === '0-20 20-30 50-60');
t('ripple on a freeze frame changes its hold', shape(R.rippleEdge(frz, 'k1', 'end', 2, DUR).doc) === '0-10 F10x5 20-30');

// Trim to the playhead
const q = R.trimToPlayhead(CUT, 13, 'start', true, DUR);
t('Q: ripple trim the start to the playhead', q.ok && shape(q.doc) === '0-10 23-30 50-60' && D.totalLength(q.doc) === 27);
const w = R.trimToPlayhead(CUT, 13, 'end', true, DUR);
t('W: ripple trim the end to the playhead', w.ok && shape(w.doc) === '0-10 20-23 50-60' && D.totalLength(w.doc) === 23);
const qn = R.trimToPlayhead(CUT, 13, 'start', false, DUR);
t('Alt+Q: no ripple, the clip before fills (a roll), length kept', qn.ok && shape(qn.doc) === '0-13 23-30 50-60' && D.totalLength(qn.doc) === 30);
const wn = R.trimToPlayhead(CUT, 13, 'end', false, DUR);
t('Alt+W: no ripple, the clip after fills', wn.ok && shape(wn.doc) === '0-10 20-23 43-60' && D.totalLength(wn.doc) === 30);
t('no ripple with nothing before to fill says why', !R.trimToPlayhead(CUT, 4, 'start', false, DUR).ok && /ripple/.test(R.trimToPlayhead(CUT, 4, 'start', false, DUR).reason));
t('trim to playhead on the clip edge does nothing', !R.trimToPlayhead(CUT, 10, 'start', true, DUR).ok);
const qf = R.trimToPlayhead(doc([{ start: 0, end: 20, speed: 2 }, [30, 40]]), 4, 'start', true, DUR);
t('Q on a 2x clip trims 8 s of source for 4 s of edit', qf.ok && shape(qf.doc) === '8-20 30-40');
const qr = R.trimToPlayhead(doc([{ start: 0, end: 10, reverse: true }]), 4, 'start', true, DUR);
t('Q on a reversed clip trims its source end', qr.ok && shape(qr.doc) === '0-6');
const qz = R.trimToPlayhead(frz, 11, 'end', true, DUR);
t('W on a freeze frame shortens its hold', qz.ok && shape(qz.doc) === '0-10 F10x1 20-30');
const ex = R.extendToPlayhead(CUT, 12.5, DUR);
t('E: the nearest cut rolls to the playhead', ex.ok && shape(ex.doc) === '0-12.5 22.5-30 50-60');
t('cut near', R.cutNear(CUT, 18) === 2 && R.cutNear(CUT, 2) === 1 && R.cutNear(doc([[0, 5]]), 1) === -1);

// Nudge a cut by one frame
const n1 = R.rollCut(CUT, 1, D.FRAME_SEC, DUR);
t('nudge a cut one frame later', shape(n1.doc) === '0-10.033 20.033-30 50-60');
const n2 = R.rollCut(CUT, 1, -D.FRAME_SEC, DUR);
t('nudge a cut one frame earlier', shape(n2.doc) === '0-9.967 19.967-30 50-60');

// Every result keeps the play-once rule
let all = true;
for (const base of [CUT, SPLIT, contig, frz, fast, fastSplit, rev]) for (let i = 0; i < base.clips.length; i++) for (const d of [-7, -1, -0.033, 0.033, 1, 7]) {
  for (const r of [R.rollCut(base, i, d, DUR), R.slideClip(base, base.clips[i].id, d, DUR), R.slipClip(base, base.clips[i].id, d, DUR), R.rippleEdge(base, base.clips[i].id, 'end', d, DUR)]) if (r && !once(r.doc)) all = false;
}
t('no roll, slide, slip or ripple ever shows a moment twice', all);

// The trim session (precision trimmer): many steps, one undo step, Escape gives everything back
const sess = SE.openSession(CUT, { kind: 'roll', index: 1 });
const s2 = SE.stepSession(SE.stepSession(sess, 3, DUR), -1, DUR);
t('a session steps frame by frame from where it started', near(s2.delta, 2 * D.FRAME_SEC, 1e-3) && shape(SE.sessionDoc(s2, DUR)) === '0-10.067 20.067-30 50-60');
t('a session that went nowhere has nothing to commit', SE.sessionDoc(sess, DUR) === null);
const big = SE.stepSession(sess, 100000, DUR);
t('a session is held to what the clips allow', near(big.delta, 9.95, 1e-6));
const frames = SE.framesOf(s2, DUR);
t('the two-up shows the outgoing last frame and the incoming first frame (SOURCE moments)', near(frames.a.source, 10.067 - D.FRAME_SEC, 1e-3) && near(frames.b.source, 20.067, 1e-3));
const slipS = SE.stepSession(SE.openSession(CUT, { kind: 'slip', id: 'k1' }), 30, DUR);
const sf = SE.framesOf(slipS, DUR);
t('slip two-up: the clip\'s new first and last frames', near(sf.a.source, 21, 1e-3) && near(sf.b.source, 31 - D.FRAME_SEC, 1e-3));
t('slide two-up: the frames either side of the clip', SE.framesOf(SE.openSession(CUT, { kind: 'slide', id: 'k1' }), DUR).a.source < 10 && near(SE.framesOf(SE.openSession(CUT, { kind: 'slide', id: 'k1' }), DUR).b.source, 50));
t('labels say what the step did', /Rolled/.test(SE.labelOf(s2)) && /Slipped/.test(SE.labelOf(slipS)));

// Keys: rebindable, no conflicts in either preset
for (const p of K.PRESETS) t(`trim keys add no conflict in the ${p.name} preset`, K.conflictsOf(K.bindingsOf({ preset: p.id, changed: {} })).size === 0);
t('trim actions are listed', ['trim.startToPlayhead', 'trim.endToPlayhead', 'trim.startToPlayheadKeep', 'trim.endToPlayheadKeep', 'trim.extend', 'trim.cutEarlier', 'trim.cutLater', 'trim.precision', 'trim.slip', 'trim.slide'].every((id) => K.ACTIONS.some((a) => a.id === id)));
t('Q and W like Premiere', K.bindingsOf({ preset: 'cue', changed: {} }).get('trim.startToPlayhead')[0] === 'q' && K.bindingsOf({ preset: 'premiere', changed: {} }).get('trim.endToPlayhead')[0] === 'w');

process.exit(fail ? 1 : 0);
