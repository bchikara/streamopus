// Run: node --experimental-strip-types lib/edit/__checks__/titles.check.mjs
// Title templates (../titles.ts): brand tokens on every template, every box
// inside the title-safe area on 16:9, 9:16 and 1:1 (also after changing the
// canvas), chapter-card placement through cuts, lower-third name fill and
// timing to when the person talks, opening words, quotes from the transcript.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const T = { ...(await import('../titles.ts')), ...(await import('../titleFill.ts')) };
const O = await import('../overlays.ts');
const B = await import('../../stage/brand.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); };
const FORMATS = ['landscape', 'portrait', 'square'];
const doc = (clips = [{ id: 'a', start: 0, end: 60 }], format = 'landscape') => ({ v: 1, format, clips, people: {}, layouts: [], overlays: [], sounds: [], captions: {}, audio: { loudness: 'off' } });

// ---- brand kit
for (const look of T.TITLE_LOOKS) {
  const l = T.buildTitle(look, 'landscape');
  t(`${look}: a title widget in brand tokens`, T.isTitle(l) && l.props.look === look && l.props.color === '@text' && l.props.accent === '@accent' && String(l.props.background).startsWith('@background') && l.props.font === '@heading');
}
const brand = { ...B.DEFAULT_BRAND, colors: { ...B.DEFAULT_BRAND.colors, accent: '#FF0055', background: '#102030', text: '#FAFAFA' }, logo: '/api/setups/assets/logo.png' };
const branded = B.brandLayer(T.buildTitle('lower', 'landscape'), brand);
t('brand kit colours resolve on a lower third', branded.props.accent === '#FF0055' && branded.props.color === '#FAFAFA' && branded.props.background === '#102030e6', branded.props);
t('font stays a token for the renderer', branded.props.font === '@heading' && B.brandFont(branded.props.font, { ...brand, fonts: { heading: 'Oswald', body: 'Inter' } }).startsWith("'Oswald'"));
t('logo on the opening and end cards only', T.buildTitle('opening', 'square').props.logo === true && T.buildTitle('end', 'square').props.logo === true && T.buildTitle('lower', 'square').props.logo === false);

// ---- safe areas
t('9:16 safe area keeps out of the app buttons', JSON.stringify(T.titleSafe('portrait')) === JSON.stringify({ top: 13, bottom: 25, side: 5 }));
t('16:9 and 1:1 keep a 5% title-safe margin', T.titleSafe('landscape').side === 5 && T.titleSafe('square').bottom === 5);
for (const f of FORMATS) for (const look of T.TITLE_LOOKS) {
  const l = T.buildTitle(look, f);
  t(`${look} on ${f}: inside the safe area`, T.insideSafe(l, f), { x: l.x, y: l.y, w: l.w, h: l.h });
}
const lowerPx = (f) => { const l = T.titleBox('lower', f); const px = f === 'landscape' ? [1920, 1080] : f === 'portrait' ? [1080, 1920] : [1080, 1080]; return (l.w * px[0]) / (l.h * px[1]); };
t('a lower third keeps its shape on every canvas', FORMATS.every((f) => Math.abs(lowerPx(f) - 4.4) < 0.01));
t('a lower third is wider on 9:16 (reads on a phone)', T.titleBox('lower', 'portrait').w > T.titleBox('lower', 'landscape').w);
t('canvas size names its format', T.formatOfCanvas({ w: 1080, h: 1920 }) === 'portrait' && T.formatOfCanvas({ w: 1920, h: 1080 }) === 'landscape' && T.formatOfCanvas({ w: 1080, h: 1080 }) === 'square');

// ---- refit when the canvas changes
for (const from of FORMATS) for (const to of FORMATS) {
  if (from === to) continue;
  for (const look of ['lower', 'quote']) {
  const l = T.refitTitle(T.buildTitle(look, from), from, to);
  const want = T.titleBox(look, to);
  t(`default ${look} ${from} -> ${to}: lands on that canvas's own place`, Math.abs(l.x - want.x) < 0.6 && Math.abs(l.w - want.w) < 0.6 && Math.abs(l.y - want.y) < 1.2 && T.insideSafe(l, to) && Math.abs(l.h - want.h) < 0.6, { got: [l.x, l.y, l.w, l.h], want });
  }
}
const moved = { ...T.buildTitle('quote', 'landscape'), x: 2, y: 2, w: 96, h: 50 };
const movedP = T.refitTitle(moved, 'landscape', 'portrait');
t('a title moved by hand to the edge still lands inside 9:16 safe area', T.insideSafe(movedP, 'portrait'), movedP);
t('a card stays full', T.refitTitle(T.buildTitle('end', 'landscape'), 'landscape', 'portrait').h === 100);
const withTitle = { ...doc(), overlays: [{ id: 'o1', start: 0, end: 5, layer: T.buildTitle('lower', 'landscape') }, { id: 'o2', start: 0, end: 5, layer: { ...T.buildTitle('lower', 'landscape'), type: 'text', props: { text: 'x' } } }] };
const portrait = O.withFormat(withTitle, 'portrait');
t('withFormat re-places titles inside the 9:16 safe area', T.insideSafe(portrait.overlays[0].layer, 'portrait'), portrait.overlays[0].layer);
t('withFormat leaves other layers to the old rule', portrait.overlays[1].layer.h === O.refitLayer(withTitle.overlays[1].layer, 'landscape', 'portrait').h);

// ---- placing with default motions
const placed = T.placeTitle(doc(), T.buildTitle('lower', 'landscape'), 10, 60);
const po = placed.doc.overlays[0];
t('placed at the time asked for its template length', po.start === 10 && po.end === 15, [po.start, po.end]);
t('placed with the template motions', po.enter?.kind === 'wipe' && po.enter.dir === 'left' && po.exit?.kind === 'fade');
t('end card ends with the edit', T.endAt(doc()) === 54);

// ---- chapter cards
const cut = doc([{ id: 'a', start: 0, end: 20 }, { id: 'b', start: 30, end: 60 }]);
const pins = [{ at: 0, label: 'Intro' }, { at: 25, label: 'Cut away' }, { at: 40, label: 'Second topic' }];
const cards = T.addChapterCards(cut, pins, 60);
const starts = cards.doc.overlays.map((o) => o.start);
t('a card at each kept chapter start (cut chapters skipped)', cards.added === 2 && starts[0] === 0 && starts[1] === 40, starts);
t('cards carry the chapter title and number', cards.doc.overlays[1].layer.props.title === 'Second topic' && cards.doc.overlays[1].layer.props.text === 'Chapter 3');
t('adding again makes no duplicates', T.addChapterCards(cards.doc, pins, 60).added === 0);
const opened = T.placeTitle(cut, T.buildTitle('opening', 'landscape'), 0, 60).doc;
t('no chapter card on top of the opening title', T.addChapterCards(opened, pins, 60).added === 1);

// ---- lower third fill and timing
const talks = [{ person: 'p1', start: 3, end: 4, words: 2 }, { person: 'p2', start: 5, end: 12, words: 20 }, { person: 'p1', start: 22, end: 35, words: 30 }];
t('placed when the person next talks (short remarks ignored)', T.whenSpeaking(doc(), talks, 'p1', 0) === 22.5);
t('at the playhead when they are talking there', T.whenSpeaking(doc(), talks, 'p1', 25) === 25);
t('after their last talk: their first kept talk', T.whenSpeaking(doc(), talks, 'p2', 40) === 5.5);
t('never heard: the playhead', T.whenSpeaking(doc(), talks, 'p9', 7) === 7);
const cutTalk = doc([{ id: 'a', start: 0, end: 15 }, { id: 'b', start: 40, end: 60 }]);
t('talk that was cut does not count', T.whenSpeaking(cutTalk, talks, 'p1', 0) === 0);
const named = T.placeTitle(doc(), T.buildTitle('lower', 'landscape', { title: 'Ana Ruiz', subtitle: 'Founder, Acme', person: 'p1' }), 5, 60).doc;
t('the name is filled in', named.overlays[0].layer.props.title === 'Ana Ruiz');
t('a second lower third for the same person starts with the role typed before', T.roleFor(named, 'p1') === 'Founder, Acme' && T.roleFor(named, 'p2') === null);

// ---- opening words and quotes
t('opening: take name over the show name', JSON.stringify(T.openingWords('The Show', 'Episode 4')) === JSON.stringify({ title: 'Episode 4', subtitle: 'The Show' }));
t('opening: one name when they match', T.openingWords('Same', 'same').subtitle === '');
const words = [['So', 0], ['hello.', 0.4], ['The', 1], ['best', 1.3], ['ideas', 1.6], ['are', 2], ['simple.', 2.3], ['Right', 3]].map(([text, s]) => ({ text, start: s, end: s + 0.3, speaker: 'Ana' }));
const q = T.sentenceAt(words, 1.7);
t('quote: the sentence said at the playhead', q?.text === 'The best ideas are simple.' && q.speaker === 'Ana', q);

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
