// Run: node --experimental-strip-types lib/edit/__checks__/images.check.mjs
// Image clips (../images.ts) and their Ken Burns through the document's rules (../doc.ts): adding a picture
// at the playhead, at the end and before a clip (a 5 s freeze frame on the picture's own slot, added as often
// as wanted); the edited <-> source mapping around it; replacing a clip keeps its length; dragging its length;
// splitting and cutting a moving image keeps its motion continuous; Fit/Fill and Ken Burns on and off.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const I = await import('../images.ts');
const K = await import('../keyframes.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra !== '' ? '  ' + JSON.stringify(extra) : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const S = D.SOURCE_STRIDE;
const base = () => ({ v: 1, format: 'landscape', clips: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 30 }], people: {}, layouts: [{ id: 'l', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: {}, audio: { loudness: '-16' } });

// ---- adding
const a = I.addImage(base(), 'pic', { edited: 4 });
const img = a.doc.clips.find((c) => c.id === a.clipId);
t('added at the playhead: the clip under it is split and the picture goes between', a.doc.clips.length === 4 && a.doc.clips[1].id === a.clipId && a.at === 4, a.doc.clips.map((c) => c.id));
t('a 5 s freeze frame of the picture slot', img.start === S && img.end === S && img.hold === K.IMAGE_DEFAULT_SEC && a.doc.sources[0].id === 'pic' && a.doc.sources[0].dur === I.IMAGE_SLOT_SEC);
t('the edit is 5 s longer', near(D.totalLength(a.doc), 25));
t('edited time inside the image clip maps to the picture slot', D.editedToSource(a.doc, 6) === S && D.locate(a.doc, 6).clip.id === a.clipId);
t('after it, the take carries on where it was split', near(D.editedToSource(a.doc, 9), 4) && D.sourceToEdited(a.doc, 4) === 9);
t('a picture is not "cut" from the take: nothing removed', D.removedSections(a.doc, 30).every((r) => r.start < S), D.removedSections(a.doc, 30));
const twice = I.addImage(a.doc, 'pic', 'end', 2);
t('the same picture again, at the end, with its own length; still one source', twice.doc.clips.length === 5 && twice.doc.sources.length === 1 && D.clipLength(twice.doc.clips[4]) === 2 && near(twice.at, 25));
const before = I.addImage(base(), 'pic', { index: 1 });
t('dropped before a clip', before.doc.clips[1].id === before.clipId && near(before.at, 10));

// ---- length, replace
const longer = D.setHold(a.doc, a.clipId, 12);
t('dragged longer like a freeze frame', D.clipLength(longer.clips[1]) === 12 && near(D.totalLength(longer), 32));
const rep = I.replaceWithImage(base(), 'b', 'pic');
t('replace: the picture takes the clip place for the clip length', rep.doc.clips[1].hold === 10 && rep.doc.clips[1].id === 'b' && rep.doc.clips[1].start === S);

// ---- look
let d = I.setImageLook(a.doc, a.clipId, { fill: true });
t('Fill is stored; Fit is the default and is not', d.clips[1].image.fill === true && I.setImageLook(d, a.clipId, { fill: null }).clips[1].image === undefined);
d = I.setKenBurns(a.doc, a.clipId, true);
t('Ken Burns on: a gentle push in from the middle', JSON.stringify(d.clips[1].image) === JSON.stringify({ from: K.KB_START, to: K.KB_END }), d.clips[1].image);
t('off again: the start framing stays as a fixed crop', JSON.stringify(I.setKenBurns(d, a.clipId, false).clips[1].image) === JSON.stringify({ from: K.KB_START }));
d = I.setImageLook(d, a.clipId, { from: { x: 0.2, y: 0.3, z: 1 }, to: { x: 0.8, y: 0.6, z: 2 } });
d = I.setImageEase(d, a.clipId, 'inOut');
const img2 = { w: 1600, h: 1200 }; const cv = { w: 1920, h: 1080 };
const whole = (off) => K.imageView(img2, cv, d.clips[1].image, off, 5);

// ---- split and cut keep the motion going
const split = D.splitAt(d, 6);
const [p1, p2] = [split.clips[1], split.clips[2]];
t('split: two pieces of the picture, 2 s and 3 s', p1.hold === 2 && p2.hold === 3 && p1.image.part[1] === 0.4 && p2.image.part[0] === 0.4, [p1.image.part, p2.image.part]);
let worst = 0;
for (let off = 0; off <= 5; off += 0.05) {
  const v = off < 2 ? K.imageView(img2, cv, p1.image, off, 2) : K.imageView(img2, cv, p2.image, off - 2, 3);
  const w = whole(off);
  worst = Math.max(worst, Math.abs(v.x - w.x), Math.abs(v.y - w.y), Math.abs(v.w - w.w));
}
t('split pieces frame every moment as the whole clip did (easing included)', worst < 1e-5, worst);
const cut = D.deleteRange(d, 5, 6);
const [head, tail] = cut.clips.filter((c) => c.start === S);
t('cutting 1-2 s out of a moving picture: what is left keeps its moments of the motion', head.hold === 1 && tail.hold === 3 && near(head.image.part[1], 0.2) && near(tail.image.part[0], 0.4) && tail.image.part[1] === 1, [head.image.part, tail.image.part]);
t('a still picture split stays plain', D.splitAt(a.doc, 6).clips[1].image === undefined);
t('setting the framing again drops a piece stretch', I.setImageLook(split, p2.id, { to: { x: 0.5, y: 0.5, z: 1.5 } }).clips[2].image.part === undefined);

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
