// Run: node --experimental-strip-types lib/edit/__checks__/templates.check.mjs
// Edit templates (../templates.ts, ../templateApply.ts, ../templateBuiltins.ts): extracting a look
// leaks no content (clips, words, people, markers, sources, typed names); applying lands placements
// sensibly on edits of different lengths, canvases and sources; nothing of the person's is removed;
// applying twice changes nothing more; built-ins are in brand tokens and apply cleanly.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const T = await import('../templates.ts');
const A = await import('../templateApply.ts');
const B = await import('../templateBuiltins.ts');
const D = await import('../doc.ts');
const Ti = await import('../titles.ts');
const F = await import('../titleFill.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); };

const HOST = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const GUEST = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SECRET = 'Dr. Zelda Quark';
const base = (over = {}) => ({ v: 1, format: 'landscape', clips: [{ id: 'a', start: 0, end: 600 }], people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'clean' }, audio: { loudness: '-16' }, ...over });

// ---- a fully dressed edit to extract from
const lower = Ti.buildTitle('lower', 'landscape', { title: SECRET, subtitle: 'Secret role', person: GUEST });
lower.props.style = 'pill'; lower.props.accent = '#FF0055';
const opening = Ti.buildTitle('opening', 'landscape', { title: 'Episode 41: the secret', subtitle: 'My show' });
const end = Ti.buildTitle('end', 'landscape', { title: 'See you next week', subtitle: 'Subscribe', text: 'myshow.fm' });
const quote = Ti.buildTitle('quote', 'landscape', { title: 'A secret quote' });
const textLayer = { ...Ti.buildTitle('lower', 'landscape'), type: 'text', props: { text: 'secret text layer' } };
const dressed = base({
  clips: [{ id: 'a', start: 0, end: 100 }, { id: 'b', start: 120, end: 300 }, { id: 'c', start: 100000, end: 100050 }],
  sources: [{ id: '65f000000000000000000001', at: 100000, dur: 80 }],
  people: { [HOST]: { voice: { eq: 'warm' }, camera: { exposure: 0.4, temperature: 0.2, crop: { t: 0.1, r: 0, b: 0, l: 0 }, zoom: 1.4, rotate: 90 } }, [GUEST]: { voice: { eq: 'warm' }, hidden: true } },
  layouts: [{ id: 'l1', at: 0, kind: 'speaker', focus: HOST }, { id: 'l2', at: 40, kind: 'speaker', focus: GUEST }, { id: 'l3', at: 80, kind: 'grid' }, { id: 'l4', at: 150, kind: 'speaker', focus: HOST }],
  overlays: [
    { id: 'o1', start: 0, end: 4, layer: { ...opening, id: 'o1' }, enter: { kind: 'fade', sec: 0.6 } },
    { id: 'o2', start: 30, end: 35, layer: { ...lower, id: 'o2' }, enter: { kind: 'wipe', sec: 0.5, dir: 'left' } },
    { id: 'o3', start: 280, end: 286, layer: { ...end, id: 'o3' } },
    { id: 'o4', start: 50, end: 56, layer: { ...quote, id: 'o4' } },
    { id: 'o5', start: 60, end: 66, layer: { ...textLayer, id: 'o5' } },
  ],
  sounds: [
    { id: 's1', src: '/api/setups/assets/11111111-1111-1111-1111-111111111111.mp3', name: 'Theme bed', at: 0, start: 0, end: 280, volume: 0.15, kind: 'music', duck: true, fadeIn: 1, fadeOut: 2 },
    { id: 's2', src: '/api/setups/assets/22222222-2222-2222-2222-222222222222.mp3', name: 'Sting', at: 0, start: 0, end: 3, volume: 1, kind: 'effect' },
    { id: 's3', src: '/api/setups/assets/33333333-3333-3333-3333-333333333333.mp3', name: 'Outro', at: 320, start: 0, end: 10, volume: 0.8 },
    { id: 's4', src: 'take', name: 'Detached', at: 10, start: 10, end: 20, volume: 1, clip: 'a' },
    { id: 's5', src: '/api/setups/assets/44444444-4444-4444-4444-444444444444.webm', name: 'My voiceover secret', at: 50, start: 0, end: 5, volume: 1, kind: 'voice' },
  ],
  captions: { on: true, style: 'bold', look: { ...{ font: 'Inter' } }, splits: [12.3], hidden: [{ start: 5, end: 6 }], lineBreaks: [7] },
  transitions: [{ clip: 'b', kind: 'push', dur: 0.4 }, { clip: 'c', kind: 'push', dur: 0.4 }],
  markers: [{ id: 'm1', at: 12, label: 'secret marker' }], zooms: [{ id: 'z1', start: 10, end: 12, scale: 1.3 }], exportPreset: 'youtube',
});
const look = T.extractTemplate(dressed);
const json = JSON.stringify(look);

// ---- no content leaks
for (const leak of [SECRET, 'Secret role', 'Episode 41', 'secret quote', 'secret text layer', 'secret marker', 'My voiceover', HOST, GUEST, '65f000000000000000000001', '"clips"', '"markers"', '"splits"', '"hidden"', '"lineBreaks"', '"zooms"', '"sources"', '"people"', 'Detached'])
  t(`no leak: ${leak}`, !json.includes(leak));
t('end card keeps its sign-off words (same every episode)', look.titles.find((x) => x.look === 'end')?.words?.text === 'myshow.fm');
t('titles kept as placements with style: opening, lower, end (no quote)', look.titles.map((x) => x.look).join() === 'opening,lower,end', look.titles.map((x) => x.look));
t('lower third keeps its style and box', look.titles[1].style === 'pill' && look.titles[1].accent === '#FF0055' && look.titles[1].box?.on === 'landscape' && look.titles[1].enter?.kind === 'wipe');
t('layout read as Follow the speaker', look.layout?.rule === 'follow' && look.layout.style === 'speaker');
t('captions: look only', look.captions.on === true && look.captions.style === 'bold' && Object.keys(look.captions).join() === 'on,style,look');
t('sounds by role: bed, intro, outro; voiceover and detached left out', look.sounds.map((s) => s.role).join() === 'bed,intro,outro' && look.sounds[0].duck === true, look.sounds);
t('picture: colour only (no crop, zoom, rotation)', look.picture.exposure === 0.4 && look.picture.temperature === 0.2 && !('crop' in look.picture) && !('zoom' in look.picture) && !('rotate' in look.picture));
t('voice, audio, export preset, transitions kept', look.voice.eq === 'warm' && look.audio.loudness === '-16' && look.exportPreset === 'youtube' && look.transitions.look.kind === 'push' && look.transitions.all === true);

// ---- applying: context
const talks = [{ person: HOST, start: 2, end: 20, words: 40 }, { person: GUEST, start: 25, end: 60, words: 90 }, { person: HOST, start: 61, end: 300, words: 400 }];
const people = [{ id: HOST, name: 'Ana', host: true }, { id: GUEST, name: 'Ben' }];
const ctx = (duration, over = {}) => ({ duration, people, talks, chapters: [{ at: 0, label: 'Intro' }, { at: 130, label: 'Part two' }], take: 'Episode 42', show: 'My show', ...over });

// A different, shorter edit with the person's own work on it.
const userLower = Ti.buildTitle('lower', 'landscape', { title: 'Ana Typed', subtitle: 'Typed role', person: HOST });
const mine = base({
  clips: [{ id: 'x', start: 0, end: 50 }, { id: 'y', start: 70, end: 200 }],
  people: { [HOST]: { camera: { crop: { t: 0.2, r: 0, b: 0, l: 0 }, exposure: -1 } } },
  overlays: [{ id: 'u1', start: 10, end: 15, layer: { ...userLower, id: 'u1' } }, { id: 'u2', start: 20, end: 25, layer: { ...textLayer, id: 'u2', props: { text: 'mine' } } }],
  sounds: [{ id: 'm', src: '/api/setups/assets/55555555-5555-5555-5555-555555555555.mp3', name: 'Mine', at: 5, start: 0, end: 4, volume: 0.7 }],
  captions: { on: false, style: 'clean', splits: [3], joins: [4], hidden: [{ start: 1, end: 2 }] },
  markers: [{ id: 'mk', at: 30, label: 'my marker' }],
});
const applied = A.applyTemplate(mine, look, ctx(200));
const out = applied.doc;
t('one result for the whole template (one undo step)', out !== mine && applied.changes.length >= 8, applied.changes.map((c) => c.part));
t('nothing of the person is removed (clips, words fixes, markers, layers, sounds)', A.keepsWork(mine, out));
t('the person\'s lower third keeps its words and timing, takes the style', (() => { const o = out.overlays.find((x) => x.id === 'u1'); return o.layer.props.title === 'Ana Typed' && o.layer.props.subtitle === 'Typed role' && o.start === 10 && o.layer.props.style === 'pill' && o.layer.props.accent === '#FF0055'; })());
t('no second name for someone who already has one; the guest gets one when they first talk', out.overlays.filter((o) => Ti.isTitle(o.layer) && o.layer.props.person === HOST).length === 1 && out.overlays.some((o) => o.layer.props.person === GUEST && o.layer.props.title === 'Ben' && o.start >= 25 && o.start < 27));
const op = out.overlays.find((o) => Ti.isTitle(o.layer) && Ti.lookOf(o.layer) === 'opening');
t('opening title at 0 with this take\'s words, not the old ones', op && op.start === 0 && op.layer.props.title === 'Episode 42' && op.layer.props.subtitle === 'My show');
const endCard = out.overlays.find((o) => Ti.isTitle(o.layer) && Ti.lookOf(o.layer) === 'end');
const endEdited = D.sourceToEdited(out, endCard.start);
t('end card ends at the end of THIS edit', endCard && Math.abs(endEdited + (endCard.end - endCard.start) - D.totalLength(out)) < 0.01, { endEdited, total: D.totalLength(out) });
t('no quote copied (content)', !out.overlays.some((o) => Ti.isTitle(o.layer) && Ti.lookOf(o.layer) === 'quote'));
const bed = out.sounds.find((s) => s.name === 'Theme bed');
t('music bed from 0, no longer than this edit', bed && bed.at === 0 && bed.end - bed.start <= D.totalLength(out) + 0.001);
const outro = out.sounds.find((s) => s.name === 'Outro');
t('outro ends at the end of this edit', outro && Math.abs(outro.at + outro.end - outro.start - D.totalLength(out)) < 0.01);
t('the person\'s own sound untouched', JSON.stringify(out.sounds.find((s) => s.id === 'm')) === JSON.stringify(mine.sounds[0]));
t('captions take the look, keep splits / joins / hidden', out.captions.on === true && out.captions.style === 'bold' && out.captions.splits[0] === 3 && out.captions.joins[0] === 4 && out.captions.hidden.length === 1);
t('colour replaced, this camera\'s crop kept', out.people[HOST].camera.exposure === 0.4 && out.people[HOST].camera.crop.t === 0.2);
t('voice on every person', out.people[HOST].voice.eq === 'warm' && out.people[GUEST].voice.eq === 'warm');
t('transitions on every cut of this edit', out.transitions.length === 1 && out.transitions[0].kind === 'push' && out.transitionDefault.kind === 'push');
t('layout follows who talks in this take', out.layouts.length > 1 && out.layouts.some((l) => l.focus === GUEST));
t('export preset set', out.exportPreset === 'youtube');
t('applying twice changes nothing more', A.planTemplate(out, look, ctx(200)).length === 0, A.planTemplate(out, look, ctx(200)));

// ---- different canvases
const vert = A.applyTemplate(base({ format: 'portrait', clips: [{ id: 'p', start: 0, end: 90 }] }), look, ctx(90)).doc;
t('canvas set by the template, titles inside the safe area of it', vert.format === 'landscape' && vert.overlays.filter((o) => Ti.isTitle(o.layer)).every((o) => Ti.insideSafe(o.layer, 'landscape')));
const noCanvas = { ...look }; delete noCanvas.canvas;
const onPortrait = A.applyTemplate(base({ format: 'portrait', clips: [{ id: 'p', start: 0, end: 90 }] }), noCanvas, ctx(90)).doc;
t('a 16:9 lower third re-placed inside the 9:16 safe area', onPortrait.format === 'portrait' && onPortrait.overlays.filter((o) => Ti.isTitle(o.layer)).every((o) => Ti.insideSafe(o.layer, 'portrait')), onPortrait.overlays.map((o) => [o.layer.x, o.layer.y, o.layer.w, o.layer.h]));

// ---- short edit, cut chapters, added source
const short = A.applyTemplate(base({ clips: [{ id: 'q', start: 100, end: 108 }] }), look, ctx(600)).doc;
t('8 s edit: titles and sounds stay inside it', short.sounds.every((s) => s.at + s.end - s.start <= 8.001) && short.overlays.every((o) => D.sourceToEdited(short, o.start) !== null));
t('chapter cards only where chapters are kept (none in a 100-108 s cut)', !short.overlays.some((o) => Ti.lookOf(o.layer) === 'chapter'));
const withChapters = A.applyTemplate(base(), { v: 1, titles: [B.BUILTIN_TEMPLATES[0].look.titles[2]] }, ctx(600)).doc;
t('a card at each kept chapter', withChapters.overlays.filter((o) => Ti.lookOf(o.layer) === 'chapter').length === 2);
const multi = base({ clips: [{ id: 'a', start: 0, end: 30 }, { id: 'b', start: 100000, end: 100040 }], sources: [{ id: '65f000000000000000000002', at: 100000, dur: 60 }], layouts: [{ id: 'l0', at: 0, kind: 'grid' }, { id: 'ls', at: 100000, kind: 'solo' }] });
const multiOut = A.applyTemplate(multi, { v: 1, layout: { rule: 'all', kind: 'split' } }, ctx(30)).doc;
t('layout rule keeps an added source\'s own layout', multiOut.layouts.some((l) => l.id === 'ls') && multiOut.layouts.find((l) => l.at === 0).kind === 'split');
const noTalk = A.applyTemplate(base(), look, ctx(600, { talks: [] }));
t('without talk known: no names guessed, no follow layout', !noTalk.doc.overlays.some((o) => Ti.lookOf(o.layer) === 'lower') && !noTalk.changes.some((c) => c.part === 'layout'));
t('only the picked parts are applied', A.applyTemplate(mine, look, ctx(200), new Set(['captions'])).changes.map((c) => c.part).join() === 'captions');

// ---- built-ins
for (const b of B.BUILTIN_TEMPLATES) {
  const titlesTokens = (b.look.titles ?? []).every((x) => x.font === '@heading' && x.accent === '@accent' && x.color === '@text' && String(x.background).startsWith('@background'));
  t(`${b.name}: brand tokens on every title`, titlesTokens);
  const r = A.applyTemplate(mine, b.look, ctx(200));
  t(`${b.name}: applies and keeps the person's work`, r.changes.length > 0 && A.keepsWork(mine, r.doc), r.changes.map((c) => c.part));
}
t('vertical short: 9:16 with brand-highlight captions', B.builtinById('builtin:short').look.canvas === 'portrait' && B.builtinById('builtin:short').look.captions.look.highlight === '@accent');
t('describeLook says each part in words', T.describeLook(B.BUILTIN_TEMPLATES[0].look).map((l) => l.part).join() === 'canvas,layout,captions,titles,transitions,audio,voice,exportPreset');
t('pickParts keeps only the named parts', JSON.stringify(Object.keys(T.pickParts(look, new Set(['audio', 'canvas'])))) === JSON.stringify(['v', 'canvas', 'audio']));
t('F.openingWords still used for the opening', F.openingWords('S', 'T').title === 'T');

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall passed');
