/**
 * Edit templates on the server (utils/editTemplateSchema.ts, services/editTemplates.ts): whatever is
 * sent, only the look is stored (no clip, word, person or marker can be smuggled in); every part is
 * cleaned like the edit's own; the query filters only ever reach the caller's own templates; an
 * edit's export preset is kept and old edits keep their fingerprint.
 * Run: npx tsx src/utils/__checks__/edit-template.check.ts
 */
import { docHashOf } from '../docHash';
import { defaultEditDoc, sanitizeEditDoc } from '../editSchema';
import { isEmptyLook, sanitizeTemplateLook } from '../editTemplateSchema';
import { cleanTemplateName, listFilter, ownedFilter, ownedTemplateFilter } from '../../services/editTemplates';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const PERSON = '65a1b2c3d4e5f60718293a4b';
const sent = {
  v: 1, canvas: 'portrait', layout: { rule: 'follow', style: 'speaker', focus: PERSON },
  captions: { on: true, style: 'bold', look: { font: 'Montserrat', weight: 800, size: 6 }, splits: [1, 2], hidden: [{ start: 1, end: 2 }], fixes: { '1.2': 'secret' } },
  titles: [
    { look: 'opening', sec: 4, style: 'brand', font: '@heading', color: '@text', accent: '@accent', background: '@background', size: 1, logo: true, title: 'Episode secret', words: { title: 'no' } },
    { look: 'lower', sec: 5, style: 'pill', font: 'Comic Sans', color: 'red;}', accent: '#FF0055', background: '@background:e6', size: 9, person: PERSON, box: { x: 90, y: 75, w: 42, h: 17, on: 'landscape' }, enter: { kind: 'wipe', sec: 0.5 } },
    { look: 'lower', sec: 5 },
    { look: 'quote', sec: 6 },
    { look: 'end', sec: 6, words: { title: 'Thanks', subtitle: 'Subscribe', text: 'myshow.fm', extra: 'x' } },
  ],
  transitions: { look: { kind: 'push', dur: 9 }, all: true, list: [{ clip: 'a' }] },
  sounds: [
    { role: 'bed', src: '/api/setups/assets/11111111-1111-1111-1111-111111111111.mp3', name: 'Theme', start: 0, end: 120, volume: 5, duck: true },
    { role: 'bed', src: 'https://example.com/b.mp3', name: 'Second bed', start: 0, end: 10, volume: 1 },
    { role: 'intro', src: 'javascript:alert(1)', name: 'Bad', start: 0, end: 3, volume: 1 },
    { role: 'outro', src: 'https://example.com/o.mp3', name: 'Outro', start: 0, end: 10, volume: 1, at: 99, anchor: 4 },
  ],
  audio: { loudness: '-14', enhance: true, enhanceLevel: 'strong', extra: 1 },
  voice: { eq: 'boost', gate: -200 },
  picture: { exposure: 9, temperature: 0.3, crop: { t: 0.2, r: 0, b: 0, l: 0 }, zoom: 2, rotate: 90 },
  exportPreset: 'vertical',
  clips: [{ id: 'a', start: 0, end: 10 }], people: { [PERSON]: { hidden: true } }, markers: [{ at: 1, label: 'secret' }], overlays: [{ id: 'x' }], sources: [{ id: PERSON, at: 100000, dur: 5 }],
};
const look = sanitizeTemplateLook(sent);
const json = JSON.stringify(look);
for (const leak of ['clips', 'people', 'markers', 'overlays', 'sources', 'splits', 'hidden', 'fixes', 'secret', PERSON, 'Episode', 'javascript', '"at"', 'anchor', 'focus', 'list'])
  check(!json.includes(leak), `no content kept: ${leak}`, json);
check(look.canvas === 'portrait' && look.layout?.rule === 'follow' && look.exportPreset === 'vertical', 'canvas, layout rule and preset kept');
check(look.titles?.map((t) => t.look).join() === 'opening,lower,end', 'one title per look; quote is content and dropped', look.titles);
const lower = look.titles?.[1];
check(lower?.font === '@heading' && lower.color === '@text' && lower.accent === '#FF0055' && lower.size === 3, 'title style cleaned (unknown font and bad colour fall back, size held)', lower);
check(lower?.box?.x === 58 && lower.box.w === 42 && lower.box.on === 'landscape', 'title box held on the canvas', lower?.box);
check(lower?.enter?.kind === 'wipe' && lower.enter.dir === 'left', 'title motion cleaned like an overlay');
check(look.titles?.[0].words === undefined && look.titles?.[2].words?.text === 'myshow.fm' && !('extra' in (look.titles?.[2].words ?? {})), 'only the end card keeps words');
check(look.transitions?.look.kind === 'push' && look.transitions.look.dur === 2 && look.transitions.all === true, 'transition look held to 2 s');
check(look.sounds?.map((s) => s.role).join() === 'bed,outro' && look.sounds[0].volume === 2, 'one sound per role, unsafe source dropped, volume held', look.sounds);
check(look.audio?.loudness === '-14' && look.audio.enhanceLevel === 'strong' && !('extra' in (look.audio ?? {})), 'audio cleaned');
check(look.voice?.eq === 'boost' && look.voice.gate === -70, 'voice cleaned like a person\'s');
check(look.picture?.exposure === 2 && look.picture.temperature === 0.3 && !('crop' in (look.picture ?? {})) && !('zoom' in (look.picture ?? {})) && !('rotate' in (look.picture ?? {})), 'picture: colour only', look.picture);
check(isEmptyLook(sanitizeTemplateLook({ clips: [1], people: {} })) && isEmptyLook(sanitizeTemplateLook('x')) && isEmptyLook(sanitizeTemplateLook(null)), 'content alone is an empty template');
check(JSON.stringify(sanitizeTemplateLook(look)) === json, 'cleaning twice changes nothing');

// ---- ownership
const me = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const show = 'cccccccccccccccccccccccc';
const f = listFilter(me, show) as { userId: { toString(): string }; $or: Array<Record<string, unknown>> };
check(String(f.userId) === me && f.$or.length === 2 && f.$or[0].projectId === null && String(f.$or[1].projectId) === show, 'in a show: mine for every show and mine for this show');
check(String((listFilter(me, null) as { userId: unknown }).userId) === me && Object.keys(listFilter(me, null) ?? {}).join() === 'userId,workspaceId' && (listFilter(me, null) as { workspaceId: unknown }).workspaceId === null, 'no show named: all of my private ones, nobody else\'s');
check((listFilter(me, show) as { workspaceId: unknown }).workspaceId === null, 'in a show: private ones only (shared copies come through the workspace)');
const ot = ownedTemplateFilter('dddddddddddddddddddddddd', me) as { workspaceId: unknown };
check(ot.workspaceId === null && ownedTemplateFilter({ $ne: null }, me) === null, 'changing a template matches private rows only, never a shared copy');
check(listFilter('bad', show) === null && listFilter(me, '{"$ne":null}') === null, 'a malformed user or show lists nothing');
const o = ownedFilter('dddddddddddddddddddddddd', me) as { _id: unknown; userId: unknown };
check(String(o._id) === 'dddddddddddddddddddddddd' && String(o.userId) === me, 'one template: by id AND owner');
check(ownedFilter({ $ne: null }, me) === null && ownedFilter('x', me) === null && ownedFilter('dddddddddddddddddddddddd', '') === null, 'an operator object or bad id never reaches the query');
check(cleanTemplateName('  My   show\nlook  ') === 'My show look' && cleanTemplateName('x'.repeat(100)).length === 60 && cleanTemplateName(5) === '', 'names cleaned');

// ---- the edit keeps its export preset; old edits are unchanged
const made = defaultEditDoc(30);
if (!made.ok) throw new Error('no default document');
const again = sanitizeEditDoc(JSON.parse(JSON.stringify(made.doc)), 30);
check(again.ok && !('exportPreset' in again.doc) && docHashOf(again.doc) === docHashOf(made.doc), 'an edit without a preset is stored and hashed as before');
const withPreset = sanitizeEditDoc({ ...made.doc, exportPreset: 'podcast' }, 30);
const badPreset = sanitizeEditDoc({ ...made.doc, exportPreset: 'tiktok-8k' }, 30);
check(withPreset.ok && withPreset.doc.exportPreset === 'podcast' && badPreset.ok && !('exportPreset' in badPreset.doc), 'a known preset is kept, another dropped');

process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
