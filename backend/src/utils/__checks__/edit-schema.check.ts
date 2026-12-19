// Standalone check for the video editor's document rules (utils/editSchema.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/edit-schema.check.ts
//
// Asserts what the editor relies on: a new edit covers the whole take, times
// stay inside the take, short or broken clips are dropped, an edit with no
// usable clip is refused with a plain reason, limits are refused, ids are
// made or de-duplicated, unknown keys are dropped, media addresses follow the
// scene rule, and bad input never throws.

import { canvasFor, defaultEditDoc, editedDuration, sanitizeEditDoc, MAX_CLIPS, MAX_LAYOUTS, MAX_OVERLAYS, MAX_SOUNDS, type EditDoc } from '../editSchema';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
function clean(input: unknown, duration = 100): EditDoc {
  const r = sanitizeEditDoc(input, duration);
  if (!r.ok) throw new Error(`expected a clean doc, got: ${r.message}`);
  return r.doc;
}
const reason = (input: unknown, duration = 100): string => {
  const r = sanitizeEditDoc(input, duration);
  return r.ok ? '' : r.message;
};
const A = 'a'.repeat(24);
const B = 'b'.repeat(24);

// A new edit.
const fresh = defaultEditDoc(61.2345);
check(fresh.ok, 'default doc is made');
if (fresh.ok) {
  const d = fresh.doc;
  check(d.v === 1 && d.format === 'landscape', 'default format');
  check(d.clips.length === 1 && d.clips[0].start === 0 && d.clips[0].end === 61.235, 'default: one clip over the whole take', d.clips);
  check(d.layouts.length === 1 && d.layouts[0].at === 0 && d.layouts[0].kind === 'grid', 'default layout');
  check(d.captions.on === false && d.audio.loudness === '-16', 'default captions and loudness');
  check(d.overlays.length === 0 && d.sounds.length === 0 && Object.keys(d.people).length === 0, 'default: nothing added');
  check(editedDuration(d) === 61.235, 'edited length of the default');
  check(JSON.stringify(clean(d, 61.2345)) === JSON.stringify(d), 'a clean doc stays the same when cleaned again');
}
check(!defaultEditDoc(0).ok && !defaultEditDoc(Number.NaN).ok, 'no default for a take with no length');

// Unusable input: a reason, never a throw.
for (const bad of [null, undefined, 5, 'x', [], true]) check(reason(bad).length > 0, `refuses ${JSON.stringify(bad)}`);
check(reason({}) === 'Keep at least one part of the take.', 'no clips refused', reason({}));
check(reason({ clips: 'no' }).length > 0, 'clips not a list refused');
check(reason({ clips: [{ start: 5, end: 5.01 }, { start: 'a', end: 3 }, null, { start: Number.NaN, end: 4 }, { start: Infinity, end: 2 }] }).length > 0, 'only unusable clips refused');
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ start: i * 0.01, end: i * 0.01 + 1 }));
check(reason({ clips: many(MAX_CLIPS + 1) }).includes(String(MAX_CLIPS)), 'too many clips refused');
check(clean({ clips: many(MAX_CLIPS) }).clips.length === MAX_CLIPS, 'the most clips allowed are kept');
check(reason({ clips: many(1), overlays: Array(MAX_OVERLAYS + 1).fill({}) }).includes(String(MAX_OVERLAYS)), 'too many overlays refused');
check(reason({ clips: many(1), sounds: Array(MAX_SOUNDS + 1).fill({}) }).includes(String(MAX_SOUNDS)), 'too many sounds refused');
check(reason({ clips: many(1), layouts: Array(MAX_LAYOUTS + 1).fill({}) }).includes(String(MAX_LAYOUTS)), 'too many layouts refused');

// Clips.
const c = clean({
  clips: [
    { id: 'second', start: 50, end: 60.00049 }, { id: 'first', start: 10.12345, end: 20 }, { id: 'first', start: 1, end: 2 },
    { start: -5, end: 3 }, { start: 90, end: 500 }, { start: 30, end: 30.04 }, { start: 40, end: 39 }, { id: { $gt: '' }, start: 3, end: 4, extra: 1 },
  ],
}).clips;
check(c.length === 6, 'short and backwards clips dropped', c);
check(c[0].id === 'second' && c[1].id === 'first', 'order kept as sent (clips may be reordered)');
check(c[1].start === 10.123 && c[0].end === 60, 'rounded to 3 decimals', c);
check(c[2].id !== 'first' && new Set(c.map((x) => x.id)).size === c.length, 'repeated ids replaced');
check(c[3].start === 0 && c[3].end === 3 && c[4].start === 90 && c[4].end === 100, 'kept inside the take', c);
check(typeof c[5].id === 'string' && /^[\w-]{1,40}$/.test(c[5].id) && Object.keys(c[5]).join() === 'id,start,end', 'object id replaced, unknown keys dropped', c[5]);
check(editedDuration({ clips: [{ id: 'a', start: 0, end: 1.5 }, { id: 'b', start: 4, end: 4.25 }] }) === 1.75, 'edited length adds the clips');
check(clean({ clips: [{ start: 0, end: 0.05 }] }).clips.length === 1, 'a clip of exactly the shortest length is kept');

// People.
const p = clean({ clips: many(1), people: { [A]: { hidden: true, muted: 'yes', volume: 9, x: 1 }, [B.toUpperCase()]: { volume: -1 }, nope: { hidden: true }, ['__proto__']: { hidden: true }, [`${A}0`]: {} } }).people;
check(Object.keys(p).sort().join() === [A, B].join(), 'only participant ids kept as keys', Object.keys(p));
check(p[A].hidden === true && p[A].muted === undefined && p[A].volume === 2 && p[B].volume === 0, 'person values clamped', p);
check(Object.keys(clean({ clips: many(1), people: [1, 2] }).people).length === 0, 'people not an object becomes empty');

// Layouts.
const l = clean({ clips: many(1), layouts: [{ at: 50, kind: 'solo', focus: A }, { at: 5, kind: 'pip', focus: 'someone' }, { at: 999, kind: 'split' }, { at: 1, kind: 'mosaic' }, { kind: 'screen' }, 7] }).layouts;
check(l.map((x) => x.kind).join() === 'screen,pip,solo,split', 'unknown kinds dropped, sorted by time', l);
check(l[0].at === 0 && l[3].at === 100 && l[2].focus === A && l[1].focus === undefined, 'layout time and focus cleaned', l);
check(clean({ clips: many(1), layouts: [] }).layouts[0].kind === 'grid', 'no layouts becomes a grid');

// Overlays: the scene layer rules.
const o = clean({
  clips: many(1),
  overlays: [
    { id: 'title', start: 2, end: 8, layer: { type: 'text', x: 5000, opacity: 7, props: { text: 'Hello', size: 999, evil: '<script>' } } },
    { start: 1, end: 5, layer: { type: 'image', props: { src: 'javascript:alert(1)' } } },
    { start: 1, end: 5, layer: { type: 'hologram' } }, { start: 1, end: 5 }, { start: 5, end: 5, layer: { type: 'color' } },
  ],
}).overlays;
check(o.length === 2, 'overlays without a real layer or a length dropped', o);
check(o[0].id === 'title' && o[0].layer.x === 200 && o[0].layer.opacity === 1 && o[0].layer.props.size === 20 && !('evil' in o[0].layer.props), 'layer clamped like a scene layer', o[0]);
check(o[1].layer.props.src === '', 'unsafe media address emptied');

// Sounds.
const s = clean({
  clips: many(1),
  sounds: [
    { id: 'm', src: '/api/setups/assets/music.mp3', name: '  Intro  ', at: 3.33339, start: 0, end: 12, volume: 5, fadeIn: 99, fadeOut: -1, duck: true, loop: true },
    { src: 'https://cdn.example.com/a.mp3', name: 5, at: -4, start: 1, end: 2 },
    { src: 'http://insecure.example.com/a.mp3', start: 0, end: 5 }, { src: '/api/setups/assets/../../etc/passwd', start: 0, end: 5 },
    { src: '/api/setups/assets/a.mp3', start: 4, end: 4 }, { src: { $ne: '' }, start: 0, end: 5 },
  ],
}).sounds;
check(s.length === 2, 'sounds with a bad address or no length dropped', s);
check(s[0].name === 'Intro' && s[0].at === 3.333 && s[0].volume === 2 && s[0].fadeIn === 30 && s[0].fadeOut === 0 && s[0].duck === true && !('loop' in s[0]), 'sound cleaned', s[0]);
check(s[1].name === '' && s[1].at === 0 && s[1].volume === 1 && s[1].fadeIn === undefined && s[1].duck === undefined, 'sound defaults', s[1]);
// Voiceovers recorded in the editor: kind 'voice'; `replace` (mute the people under it) only on a voice, only when true.
const v = clean({
  clips: many(1),
  sounds: [
    { src: '/api/setups/assets/v.m4a', start: 0.04, end: 6, at: 2, kind: 'voice', replace: true },
    { src: '/api/setups/assets/w.m4a', start: 0, end: 3, at: 9, kind: 'voice', replace: 'yes' },
    { src: '/api/setups/assets/m.mp3', start: 0, end: 3, at: 1, kind: 'music', replace: true },
    { src: '/api/setups/assets/x.mp3', start: 0, end: 3, at: 1, kind: 'speech' },
  ],
}).sounds;
check(v[0].kind === 'voice' && v[0].replace === true && v[0].start === 0.04, 'a voiceover that replaces the people is kept', v[0]);
check(v[1].kind === 'voice' && !('replace' in v[1]), 'replace is only kept when it is true', v[1]);
check(v[2].kind === 'music' && !('replace' in v[2]), 'only a voiceover can replace the people', v[2]);
check(v[3].kind === undefined, 'an unknown kind is dropped', v[3]);

// Top-level fields.
const t = clean({ v: 9, format: 'portrait', clips: many(1), captions: { on: true, style: 'bold-pop', font: 'x' }, audio: { loudness: '-14', enhance: true, gain: 4 }, $where: 'x', secret: 1 });
check(t.v === 1 && t.format === 'portrait' && t.captions.on && t.captions.style === 'bold-pop' && t.audio.loudness === '-14' && t.audio.enhance === true, 'top-level values kept', t);
check(Object.keys(t).join() === 'v,format,clips,people,layouts,overlays,sounds,captions,audio', 'unknown top-level keys dropped', Object.keys(t));
check(Object.keys(t.captions).join() === 'on,style' && Object.keys(t.audio).join() === 'loudness,enhance', 'unknown nested keys dropped');
check(clean({ v: 1, clips: many(1), audio: { loudness: '-16', enhance: true, enhanceLevel: 'strong' } }).audio.enhanceLevel === 'strong' && !('enhanceLevel' in clean({ v: 1, clips: many(1), audio: { loudness: '-16', enhanceLevel: 'max' } }).audio), 'clean-up strength kept when light or strong, dropped otherwise');
const u = clean({ format: 'imax', clips: many(1), captions: { on: 'yes', style: '<b>' }, audio: { loudness: '-99' } });
check(u.format === 'landscape' && u.captions.on === false && u.captions.style === 'default' && u.audio.loudness === '-16' && !('enhance' in u.audio), 'bad top-level values fall back', u);

// Nothing non-finite survives anywhere.
const flat = JSON.stringify(clean({ clips: [{ start: 0, end: 10 }], layouts: [{ at: Infinity, kind: 'grid' }], sounds: [{ src: 'https://a.b/c.mp3', start: 0, end: 3, at: Number.NaN, volume: -Infinity }] }));
check(!/null|NaN|Infinity/.test(flat), 'no non-finite numbers', flat);

// A new edit starts in the take's own shape.
check(canvasFor([{ width: 1080, height: 1920 }]) === 'portrait', 'an upright phone video opens in 9:16');
check(canvasFor([{ width: 1080, height: 1920 }, { width: 720, height: 1280 }]) === 'portrait', 'two upright cameras: 9:16');
check(canvasFor([{ width: 1080, height: 1920 }, { width: 1920, height: 1080 }]) === 'landscape', 'one upright, one wide: 16:9');
check(canvasFor([{ width: 1080, height: 1080 }, { width: 1000, height: 1050 }]) === 'square', 'square cameras: 1:1');
check(canvasFor([{ width: 1920, height: 1080 }]) === 'landscape', 'a wide camera: 16:9');
check(canvasFor([]) === 'landscape' && canvasFor([{}]) === 'landscape' && canvasFor([{ width: 0, height: 0 }]) === 'landscape', 'unknown sizes: 16:9');
check(canvasFor([{ width: 1080, height: 1920 }, {}]) === 'portrait', 'an unknown size does not outvote a known one');
const upright = defaultEditDoc(30, 'portrait');
check(upright.ok && upright.doc.format === 'portrait' && upright.doc.clips.length === 1, 'a new edit keeps the canvas it is given', upright);
const plainNew = defaultEditDoc(30);
check(plainNew.ok && plainNew.doc.format === 'landscape', 'no canvas given: 16:9');

// Markers: absent stays absent (old edits hash as before); a list is cleaned and kept, empty included.
check(!('markers' in clean({ clips: [{ start: 0, end: 10 }] })), 'no markers key: none added');
const marked = clean({ clips: [{ start: 0, end: 10 }], markers: [{ id: 'k1', at: 250, label: '  Big   moment ', color: 'red' }, { id: 'k1', at: 5, color: 'pink' }, { at: 'x' }, 'junk'] });
check(marked.markers?.length === 2, 'broken markers dropped', marked.markers);
check(marked.markers?.[0].at === 5 && marked.markers?.[0].label === 'Marker' && marked.markers?.[0].color === undefined && marked.markers?.[0].id !== 'k1', 'sorted by time, unnamed gets a name, unknown colour is the default, duplicate id replaced', marked.markers);
check(marked.markers?.[1].at === 100 && marked.markers?.[1].label === 'Big moment' && marked.markers?.[1].color === 'red', 'held to the take, label tidied, colour kept', marked.markers);
check(clean({ clips: [{ start: 0, end: 10 }], markers: [] }).markers?.length === 0, 'an emptied list is kept');

process.stdout.write(`${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
