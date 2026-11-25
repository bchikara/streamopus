// Run: node --experimental-strip-types lib/edit/__checks__/timeline-workflow.check.mjs
// Timeline workflow: picking several items (Shift ranges, Cmd/Ctrl toggles,
// marquee hit testing), group delete/move/copy/paste/duplicate on the document
// (one new document per action, clips ripple), markers (studio marks until the
// first change, through cuts, jump between), chapters mapped through cuts and
// reordering, the take's chapter rules, YouTube validation and the copied text,
// and the keymap (combos, presets, conflicts, stealing, reserved keys, storage).
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const Sel = await import('../selection.ts');
const G = await import('../groupOps.ts');
const M = await import('../markers.ts');
const C = await import('../chapters.ts');
const K = await import('../keymap.ts');
let fail = 0;
let n = 0;
const t = (name, ok, extra = '') => { n++; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => typeof a === 'number' && Math.abs(a - b) < e;
const layer = (name) => ({ id: name, type: 'text', name, x: 0, y: 0, w: 10, h: 10, rotation: 0, opacity: 1, visible: true, locked: false, crop: { t: 0, r: 0, b: 0, l: 0 }, props: { text: name } });
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });
const sound = (id, at, len) => ({ id, src: '/api/setups/assets/a.mp3', name: id, at, start: 0, end: len, volume: 1 });
const ov = (id, start, end) => ({ id, start, end, layer: layer(id) });
const ctx = { duration: 100, studio: [] };

// ---- selection maths
{
  t('one item is an ordinary selection', JSON.stringify(Sel.pickedOf([{ kind: 'clip', id: 'a' }])) === '{"kind":"clip","id":"a"}');
  t('no items is no selection', Sel.pickedOf([]) === null);
  const two = Sel.pickedOf([{ kind: 'clip', id: 'a' }, { kind: 'sound', id: 's' }, { kind: 'clip', id: 'a' }]);
  t('two kinds become many, duplicates dropped', two.kind === 'many' && two.items.length === 2);
  t('a range selection holds no items', Sel.itemsOf({ kind: 'range', from: 0, to: 2 }).length === 0);
  const on = Sel.toggleItem({ kind: 'clip', id: 'a' }, { kind: 'overlay', id: 'o' });
  t('Cmd-click adds', on.kind === 'many' && on.items.length === 2);
  const off = Sel.toggleItem(on, { kind: 'clip', id: 'a' });
  t('Cmd-click again takes away, back to one', off.kind === 'overlay' && off.id === 'o');
  t('Cmd-click the last one leaves nothing', Sel.toggleItem({ kind: 'sound', id: 's' }, { kind: 'sound', id: 's' }) === null);

  const d = doc([[0, 10], [20, 30], [40, 50], [60, 70]], { overlays: [ov('o1', 2, 4)], sounds: [sound('s1', 5, 3)] });
  const all = Sel.timedItems(d);
  t('timed items: 4 clips, 1 overlay, 1 sound', all.filter((x) => x.kind === 'clip').length === 4 && all.some((x) => x.kind === 'overlay') && all.some((x) => x.kind === 'sound'));
  const r = Sel.rangePick(all, { kind: 'clip', id: 'k1' }, { kind: 'clip', id: 'k3' }, { kind: 'clip', id: 'k1' });
  t('Shift-click: clips 2 to 4 picked, not the one before (touching edges do not count)', r.kind === 'many' && r.items.map((i) => i.id).join() === 'k1,k2,k3');
  const back = Sel.rangePick(all, { kind: 'clip', id: 'k2' }, { kind: 'clip', id: 'k0' }, { kind: 'clip', id: 'k2' });
  t('Shift-click backwards works too', back.items.map((i) => i.id).sort().join() === 'k0,k1,k2');
  const mixed = Sel.rangePick(all, { kind: 'clip', id: 'k0' }, { kind: 'sound', id: 's1' }, { kind: 'clip', id: 'k0' });
  t('Shift-click on another kind just adds it', mixed.kind === 'many' && mixed.items.length === 2);

  const boxes = [
    { kind: 'clip', id: 'a', x: 0, y: 0, w: 100, h: 50 },
    { kind: 'overlay', id: 'o', x: 120, y: 60, w: 40, h: 20 },
    { kind: 'overlay', id: 'o', x: 200, y: 60, w: 40, h: 20 },
    { kind: 'sound', id: 's', x: 300, y: 100, w: 50, h: 20 },
  ];
  const box = Sel.marqueeBox(250, 90, 110, 70);
  t('marquee box is normalised whichever way it was dragged', box.x === 110 && box.y === 70 && box.w === 140 && box.h === 20);
  const hits = Sel.marqueeHits(boxes, box);
  t('marquee hits an overlay drawn in two pieces once, misses the clip and the sound', hits.length === 1 && hits[0].id === 'o');
  t('marquee touching an edge exactly does not count', Sel.marqueeHits(boxes, { x: 100, y: 0, w: 10, h: 10 }).length === 0);
  t('marquee over everything hits all four items, each once', Sel.marqueeHits(boxes, { x: 0, y: 0, w: 400, h: 200 }).length === 3);
  t('dropped items leave the selection', Sel.stillThere(d, [{ kind: 'clip', id: 'k0' }, { kind: 'clip', id: 'gone' }, { kind: 'marker', id: 'm' }], new Set(['m'])).length === 2);
}

// ---- group operations
{
  const d = doc([[0, 10], [20, 30], [40, 50], [60, 70]], { overlays: [ov('o1', 25, 28), ov('o2', 45, 48)], sounds: [sound('s1', 5, 3), sound('s2', 12, 2)] });
  const del = G.deleteItems(d, ctx, [{ kind: 'clip', id: 'k1' }, { kind: 'clip', id: 'k2' }, { kind: 'sound', id: 's1' }]);
  t('group delete: one new document', del.ok && del.doc !== d);
  t('group delete: clips ripple (20 s left, order kept)', del.ok && D.totalLength(del.doc) === 20 && del.doc.clips.map((c) => c.id).join() === 'k0,k3');
  t('group delete: the sound went, the other stayed', del.ok && del.doc.sounds.length === 1 && del.doc.sounds[0].id === 's2');
  t('group delete: overlays on removed clips are hidden, not deleted (they follow the content)', del.ok && del.doc.overlays.length === 2);
  t('group delete: one label for the undo step', del.ok && del.label === 'Deleted 3 items');
  const allClips = G.deleteItems(d, ctx, d.clips.map((c) => ({ kind: 'clip', id: c.id })));
  t('deleting every clip is refused with a plain reason, nothing changes', !allClips.ok && /Keep at least one/.test(allClips.message));
  const sameKind = G.deleteItems(d, ctx, [{ kind: 'clip', id: 'k0' }, { kind: 'clip', id: 'k3' }]);
  t('label names the kind when there is one kind', sameKind.ok && sameKind.label === 'Deleted 2 clips');
  const rippled = sameKind.ok ? D.spans(sameKind.doc) : [];
  t('ripple: what followed closes up with no gap', rippled.length === 2 && rippled[0].from === 0 && rippled[1].from === 10 && rippled[1].to === 20);

  const mv = G.moveItems(d, ctx, [{ kind: 'overlay', id: 'o1' }, { kind: 'sound', id: 's1' }], 2);
  const o1 = mv.ok ? D.sourceToEdited(mv.doc, mv.doc.overlays.find((o) => o.id === 'o1').start) : null;
  t('group move: overlay moves by 2 s in the result', mv.ok && near(o1, 17), String(o1));
  t('group move: sound moves by 2 s, spacing kept', mv.ok && near(mv.doc.sounds.find((s) => s.id === 's1').at, 7));
  t('group move: untouched sound stays', mv.ok && mv.doc.sounds.find((s) => s.id === 's2').at === 12);
  const far = G.moveItems(d, ctx, [{ kind: 'overlay', id: 'o1' }, { kind: 'sound', id: 's1' }], -100);
  t('group move stops at the start for the whole group (sound at 0, overlay 5 s after it)', far.ok && far.doc.sounds.find((s) => s.id === 's1').at === 0 && near(D.sourceToEdited(far.doc, far.doc.overlays.find((o) => o.id === 'o1').start), 10));
  const lim = G.moveLimits(d, ctx, [{ kind: 'overlay', id: 'o2' }]);
  t('move limits: an overlay may go back to 0 and on until it ends at the end', near(lim.min, -25) && near(lim.max, 12));
  const clipsOnly = G.moveItems(d, ctx, [{ kind: 'clip', id: 'k0' }], 3);
  t('clips are not moved by a group move; it says how', !clipsOnly.ok && /one at a time/.test(clipsOnly.message));

  const copied = G.copyItems(d, ctx, [{ kind: 'overlay', id: 'o1' }, { kind: 'sound', id: 's2' }, { kind: 'clip', id: 'k0' }]);
  t('copy with a clip picked takes the clip alone (layers on it come along with the take)', copied.length === 1 && copied[0].kind === 'clip' && copied[0].clip.id === 'k0');
  const loose = G.copyItems(d, ctx, [{ kind: 'overlay', id: 'o1' }, { kind: 'sound', id: 's2' }]);
  t('copy keeps layers and sounds with their spacing', loose.length === 2 && loose.find((c) => c.kind === 'sound').offset === 0 && loose.find((c) => c.kind === 'overlay').offset === 3);
  const pasted = G.pasteItems(d, ctx, loose, 30);
  t('paste: new items, first at the playhead, spacing kept', pasted.ok && pasted.items.length === 2 && pasted.doc.sounds.length === 3 && pasted.doc.sounds.at(-1).at === 30 && near(D.sourceToEdited(pasted.doc, pasted.doc.overlays.at(-1).start), 33));
  t('paste: one label', pasted.ok && pasted.label === 'Pasted 2 items');
  const full = { ...d, sounds: Array.from({ length: 50 }, (_, i) => sound(`x${i}`, 1, 1)) };
  t('paste past the sound limit is refused before anything is added', !G.pasteItems(full, ctx, loose, 1).ok);
  const dup = G.duplicateItems(d, ctx, [{ kind: 'sound', id: 's1' }, { kind: 'sound', id: 's2' }]);
  t('duplicate lands right after the group (group 5..14, copies at 14 and 21)', dup.ok && dup.doc.sounds.length === 4 && dup.doc.sounds[2].at === 14 && dup.doc.sounds[3].at === 21);
  const dupClip = G.duplicateItems(d, ctx, [{ kind: 'clip', id: 'k0' }]);
  t('duplicating a clip puts a repeat right after it, one undo label', dupClip.ok && dupClip.doc.clips.length === 5 && dupClip.doc.clips[1].repeat === true && dupClip.doc.clips[1].start === 0 && dupClip.label === 'Duplicated 1 clip');
  const lifted = G.liftItems(d, ctx, [{ kind: 'clip', id: 'k1' }, { kind: 'sound', id: 's1' }]);
  t('group lift: the clip leaves a gap (length kept), the sound is deleted', lifted.ok && D.totalLength(lifted.doc) === 40 && D.isGap(lifted.doc.clips[1]) && lifted.doc.sounds.length === 1);
  const prem = K.bindingsOf({ preset: 'premiere', changed: {} });
  const cueKeys = K.bindingsOf(K.DEFAULT_PREFS);
  t('Premiere-like: Delete lifts, Shift+Delete ripple deletes', prem.get('edit.lift').includes('backspace') && prem.get('edit.delete').includes('shift+delete'));
  t('Cue: Delete still closes up, Shift+Delete lifts', cueKeys.get('edit.delete').includes('backspace') && cueKeys.get('edit.lift').includes('shift+backspace'));
}

// ---- markers
{
  const studio = [{ id: '6564aabbccddeeff00112233', at: 25, label: 'Great answer' }, { id: '6564aabbccddeeff00112234', at: 15 }];
  const d = doc([[0, 10], [20, 30]]);
  t('studio marks show as markers while the edit has none of its own', M.markersOf(d, studio).length === 2 && d.markers === undefined);
  const placed = M.placedMarkers(d, studio);
  t('a mark in a cut part is hidden; one kept is placed in edited time', placed.length === 1 && placed[0].edited === 15 && placed[0].label === 'Great answer');
  const added = M.addMarker(d, studio, 3, 'Intro');
  t('first change writes the whole list (studio marks + new) into the document', added && added.doc.markers.length === 3);
  t('a new marker is anchored to source time', added && added.doc.markers.find((m) => m.id === added.id).at === 3);
  const moved = M.moveMarker(added.doc, studio, added.id, 12);
  t('moving to edited 12 s anchors at source 22 s (inside the second clip)', moved && moved.markers.find((m) => m.id === added.id).at === 22);
  const recoloured = M.updateMarker(moved, studio, added.id, { color: 'red', label: '  Cold   open ' });
  const r = recoloured?.markers.find((m) => m.id === added.id);
  t('rename tidies spaces; recolour sticks', r?.label === 'Cold open' && r?.color === 'red');
  t('renaming to nothing keeps the old name (no change)', M.updateMarker(recoloured, studio, added.id, { label: '   ' }) === null);
  const removed = M.removeMarker(recoloured, studio, added.id);
  t('delete', removed && removed.markers.length === 2);
  const cutEarlier = { ...recoloured, clips: [{ id: 'k1', start: 20, end: 30 }] };
  t('a marker follows its content when an earlier part is cut', M.placedMarkers(cutEarlier, studio).find((m) => m.id === added.id)?.edited === 2);
  t('next stop after 5 s', M.nextStop([3, 12, 15], 5, 1) === 12);
  t('previous stop before 12 s skips the one at the playhead', M.nextStop([3, 12, 15], 12, -1) === 3);
  t('no next stop at the end', M.nextStop([3], 10, 1) === null);
  t('studio ids are kept server-safe', /^[\w-]{1,40}$/.test(M.markersOf(d, studio)[0].id));
}

// ---- chapters through cuts
{
  const lists = [{ recordingId: 'take', at: 0, chapters: [{ id: 'a', start: 0, title: 'Intro' }, { id: 'b', start: 30, title: 'Story' }, { id: 'c', start: 60, title: 'Q&A' }, { id: 'd', start: 90, title: 'Outro' }] }];
  const whole = doc([[0, 120]]);
  const all = C.chaptersInEdit(whole, lists);
  t('whole take: every chapter where it is', all.shown.map((c) => c.edited).join() === '0,30,60,90' && all.hidden === 0);
  const cut = doc([[5, 20], [40, 70], [100, 120]]);
  const cc = C.chaptersInEdit(cut, lists);
  t('a chapter whose first seconds are cut starts at its first kept moment', cc.shown[0].title === 'Intro' && cc.shown[0].edited === 0);
  t('Story starts where its kept part begins (edited 15)', cc.shown[1].title === 'Story' && cc.shown[1].edited === 15);
  t('Q&A at source 60 lands at edited 35', cc.shown[2].title === 'Q&A' && cc.shown[2].edited === 35);
  t('Outro (90..) kept from 100: edited 45', cc.shown[3].edited === 45 && cc.hidden === 0);
  const gone = doc([[0, 25], [60, 120]]);
  const cg = C.chaptersInEdit(gone, lists);
  t('a chapter with nothing kept is not in this edit, and is counted', cg.hidden === 1 && !cg.shown.some((c) => c.title === 'Story'));
  const reordered = { ...whole, clips: [{ id: 'x', start: 60, end: 120 }, { id: 'y', start: 0, end: 60 }] };
  const cr = C.chaptersInEdit(reordered, lists);
  t('reordered clips: chapters follow their content and come out in edit order', cr.shown.map((c) => c.title).join() === 'Q&A,Outro,Intro,Story' && cr.shown[2].edited === 60);
  const multi = { ...doc([[0, 50]]), clips: [{ id: 'm', start: 0, end: 50 }, { id: 'n', start: 100000, end: 100040 }], sources: [{ id: 'other', at: 100000, dur: 40 }] };
  const cm = C.chaptersInEdit(multi, [...lists, { recordingId: 'other', at: 100000, chapters: [{ id: 'z', start: 0, title: 'Second take' }] }]);
  t('an added source brings its own chapters, placed after the take', cm.shown.some((c) => c.recordingId === 'other' && c.edited === 50));
  const where = C.takeMoment(multi, 120, 'take', 55);
  t('a moment of the edit maps to the take it shows and seconds into it', where.recordingId === 'other' && near(where.start, 5));
  t('a moment of the own take maps to the edit\'s take', C.takeMoment(multi, 120, 'take', 10).recordingId === 'take');

  const take = lists[0].chapters;
  t('add 5 s after a chapter is refused with a plain reason', !C.addToList(take, 35, 'Too close').ok);
  const ok = C.addToList(take, 45, 'Middle');
  t('add between, sorted', ok.ok && ok.chapters.map((c) => c.title).join() === 'Intro,Story,Middle,Q&A,Outro');
  t('moving the take\'s first chapter later is refused and says why', !C.moveInList(take, 'a', 20).ok);
  const rem = C.removeFromList(take, 'a');
  t('removing the first: the next becomes first and starts at 0, and the note says so', rem.ok && rem.chapters[0].start === 0 && /first chapter/.test(rem.note));
  t('renaming to nothing is refused', !C.renameInList(take, 'b', '  ').ok);
  t('rename', C.renameInList(take, 'b', 'The story').chapters.find((c) => c.id === 'b').title === 'The story');
  t('move keeps the 10 s rule', !C.moveInList(take, 'c', 35).ok && C.moveInList(take, 'c', 50).ok);
}

// ---- YouTube rules and text
{
  const good = [{ edited: 0, title: 'Intro' }, { edited: 30, title: 'Story' }, { edited: 75, title: 'End' }];
  t('a good list has no problems', C.youtubeProblems(good, 120).length === 0);
  const two = C.youtubeProblems(good.slice(0, 2), 120);
  t('two chapters: says YouTube needs 3, add 1 more', two.length === 1 && two[0].level === 'block' && /Add 1 more/.test(two[0].text));
  const late = C.youtubeProblems([{ edited: 12, title: 'A' }, { edited: 40, title: 'B' }, { edited: 80, title: 'C' }], 120);
  t('first chapter late: a note (copied as 0:00), not a block', late.length === 1 && late[0].level === 'note' && /0:12/.test(late[0].text));
  const short = C.youtubeProblems([{ edited: 0, title: 'A' }, { edited: 30, title: 'B' }, { edited: 36, title: 'C' }], 120);
  t('a 6 s chapter is named with its length', short.some((p) => p.level === 'block' && /"B" is 6 s/.test(p.text)));
  const lastShort = C.youtubeProblems([{ edited: 0, title: 'A' }, { edited: 30, title: 'B' }, { edited: 115, title: 'C' }], 120);
  t('the last chapter counts to the end of the edit', lastShort.some((p) => /"C" is 5 s/.test(p.text)));
  t('YouTube text: 0:00 first, one line each', C.youtubeText([{ edited: 12, title: 'A' }, { edited: 65, title: 'B  b' }, { edited: 130, title: 'C' }]) === '0:00 A\n1:05 B b\n2:10 C');
  t('YouTube text with hours lines up', C.youtubeText([{ edited: 0, title: 'A' }, { edited: 65, title: 'B' }, { edited: 3725, title: 'C' }]) === '0:00:00 A\n0:01:05 B\n1:02:05 C');
}

// ---- keymap
{
  const ev = (key, m = {}) => ({ key, code: m.code, metaKey: !!m.meta, ctrlKey: !!m.ctrl, shiftKey: !!m.shift, altKey: !!m.alt });
  t('a letter', K.comboOf(ev('S', { shift: true })) === 'shift+s' && K.comboOf(ev('s')) === 's');
  t('Cmd and Ctrl are both mod', K.comboOf(ev('z', { meta: true, shift: true })) === 'mod+shift+z' && K.comboOf(ev('z', { ctrl: true })) === 'mod+z');
  t('? is its own key (Shift is in the character)', K.comboOf(ev('?', { shift: true })) === '?');
  t('Shift+arrow keeps Shift', K.comboOf(ev('ArrowLeft', { shift: true })) === 'shift+arrowleft');
  t('Alt+M on a Mac (µ) still reads as alt+m', K.comboOf(ev('µ', { alt: true, code: 'KeyM' })) === 'alt+m');
  t('space', K.comboOf(ev(' ')) === ' ');
  t('a modifier alone is no combo', K.comboOf(ev('Shift', { shift: true })) === null);
  t('showing: ⌘⇧Z on a Mac, Ctrl+Shift+Z elsewhere', K.showCombo('mod+shift+z', true) === '⌘⇧Z' && K.showCombo('mod+shift+z', false) === 'Ctrl+Shift+Z');
  t('showing the plus key', K.showCombo('+', true) === '+' && K.showCombo('mod++', false) === 'Ctrl++');

  for (const p of K.PRESETS) {
    const c = K.conflictsOf(K.bindingsOf({ preset: p.id, changed: {} }));
    t(`preset ${p.name} has no key used twice`, c.size === 0, [...c.keys()].join(' '));
  }
  const prem = K.bindingsOf({ preset: 'premiere', changed: {} });
  t('Premiere-like: Cmd+K splits, J/K/L and I/O as in Premiere', prem.get('edit.split').includes('mod+k') && prem.get('play.forward').includes('l') && prem.get('edit.markIn').includes('i'));
  const cue = K.bindingsOf(K.DEFAULT_PREFS);
  t('Cue: every old key still works (S, Cmd+B, Shift+Z, ?)', cue.get('edit.split').includes('s') && cue.get('edit.split').includes('mod+b') && cue.get('view.fit').includes('shift+z') && cue.get('help.keys').includes('?'));
  const taken = K.checkBind(cue, 'chapter.add', 'm');
  t('binding a used key names the action using it', !taken.ok && taken.reason === 'taken' && taken.by === 'marker.add' && /Add a marker/.test(taken.message));
  t('a browser key cannot be taken', K.checkBind(cue, 'chapter.add', 'mod+w').reason === 'reserved');
  t('a free key can be taken', K.checkBind(cue, 'chapter.add', 'shift+c').ok);
  t('the action\'s own key is no conflict', K.checkBind(cue, 'marker.add', 'm').ok);
  const stolen = K.withKeys(K.DEFAULT_PREFS, 'chapter.add', ['m'], true);
  const sb = K.bindingsOf(stolen);
  t('stealing moves the key: the other action loses it, no conflict left', sb.get('chapter.add')[0] === 'm' && sb.get('marker.add').length === 0 && K.conflictsOf(sb).size === 0);
  const raw = K.withKeys(K.DEFAULT_PREFS, 'chapter.add', ['m']);
  t('not stealing leaves a conflict that the sheet shows', K.conflictsOf(K.bindingsOf(raw)).get('m')?.length === 2);
  t('the first action listed wins a key used twice', K.lookupOf(K.bindingsOf(raw)).get('m') === 'marker.add');
  t('reset brings the preset keys back', K.bindingsOf(K.resetAction(stolen, 'chapter.add')).get('chapter.add')[0] === 'c');
  t('setting an action to its preset keys stores no change', Object.keys(K.withKeys(K.DEFAULT_PREFS, 'marker.add', ['m']).changed).length === 0);
  const parsed = K.parsePrefs(JSON.parse(JSON.stringify({ preset: 'premiere', changed: { 'marker.add': ['x', 7, 'mod+w'], nope: ['q'] } })));
  t('stored prefs are read back safely (bad keys and unknown actions dropped)', parsed.preset === 'premiere' && parsed.changed['marker.add'].join() === 'x' && !('nope' in parsed.changed));
  t('garbage in storage gives the default', K.parsePrefs('nonsense').preset === 'cue' && K.parsePrefs(null).preset === 'cue');
}

console.log(`\n${n - fail} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
