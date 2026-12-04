// Run: node lib/packs/__checks__/builder.check.mjs  (bundles the modules with esbuild first)
// The theme builder (docs/THEME_PACKS.md 13), browser and server together: the browser's slot choice, words and blank
// screens (lib/packs/builder.ts) and its view of a built pack (lib/packs/built.ts) agree with what the server builds
// (backend utils/packBuild.ts): the server's layer keys are the ones the browser offers as words, a setup made in the
// browser from a built pack passes the server's look rules as pack-owned (same tags, same stinger), "Update to x.y.z"
// is offered once a newer version is registered, the update the server builds keeps the creator's own layer, and a
// video stinger plays the pack's own file.
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'node_modules', '.cue-check');
fs.mkdirSync(dir, { recursive: true });
const entry = path.join(dir, 'builder-entry.ts');
fs.writeFileSync(entry, [
  `export * as packs from '${path.join(root, 'lib/packs/index.ts')}';`,
  `export * as built from '${path.join(root, 'lib/packs/built.ts')}';`,
  `export * as builder from '${path.join(root, 'lib/packs/builder.ts')}';`,
  `export * as look from '${path.join(root, 'lib/packs/look.ts')}';`,
  `export * as presets from '${path.join(root, 'lib/packs/presets.ts')}';`,
  `export * as sb from '${path.join(root, '../backend/src/utils/packBuild.ts')}';`,
  `export * as schema from '${path.join(root, '../backend/src/utils/sceneSchema.ts')}';`,
  `export * as rules from '${path.join(root, '../backend/src/utils/packLookRules.ts')}';`,
  `export * as restyle from '${path.join(root, '../backend/src/utils/packRestyle.ts')}';`,
  `export * as brand from '${path.join(root, '../backend/src/utils/brandSchema.ts')}';`,
].join('\n'));
const out = path.join(dir, 'builder.mjs');
execSync(`npx --no-install esbuild "${entry}" --bundle --platform=node --format=esm --outfile="${out}" --log-level=error --alias:@=${root}`, { cwd: root });
const { packs, built, builder, look, presets, sb, schema, rules, restyle, brand } = await import(out);

let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const SLOTS = ['startingSoon', 'live', 'brb', 'ending', 'offline'];
const clean = (s) => { const r = schema.sanitizeScenes(s); if (typeof r === 'string') throw new Error(r); return r; };

// 1. Slots and blank screens.
const nv = packs.packById('neon-vice');
const nvScenes = packs.packScenes(nv, {});
const slots = builder.defaultSlots(nvScenes);
t('a pack setup fills each slot with its tagged scene', SLOTS.every((s, i) => slots[s] === nvScenes[i].id));
const named = [{ id: 'a', name: 'Offline', layers: [] }, { id: 'b', name: 'Intro', layers: [] }, { id: 'c', name: 'Live', layers: [] }, { id: 'd', name: 'x', layers: [] }, { id: 'e', name: 'y', layers: [] }];
const ns = builder.defaultSlots(named);
t('scenes are matched by name, then the rest in order', ns.offline === 'a' && ns.live === 'c' && new Set(Object.values(ns)).size === 5, JSON.stringify(ns));
const blank = builder.blankScenes();
t('blank is five clean screens named for the slots', blank.length === 5 && clean(blank).length === 5 && builder.defaultSlots(blank).brb === blank[2].id);
const blankFields = builder.suggestedFields(undefined, blank, builder.defaultSlots(blank));
t('blank offers the words of each screen', blankFields.length === 5);

// 2. Server keys equal the browser's.
const tagged = sb.tagBuildScene('my-x', '1.0.0', 'live', { ...nvScenes[1], layers: [...nvScenes[1].layers, { ...nvScenes[1].layers[0], id: 'copy1' }] }, { type: 'fade', ms: 300, src: '', cutAt: 500 }, '2');
const keys = builder.layerKeys({ ...nvScenes[1], layers: [...nvScenes[1].layers, { ...nvScenes[1].layers[0], id: 'copy1' }] });
t('the server tags layers with the keys the browser offers', tagged.layers.every((l, i) => l.pack.key === [...keys.values()][i]) && [...keys.values()].some((k) => k.endsWith('#2')));
const fields = builder.suggestedFields(nv, nvScenes, slots);
t('a pack\'s own words are offered where its layers still are', fields.length === nv.fields.length && fields.every((f) => f.targets.length > 0));

// 3. A built pack, from the server, used in the browser.
const start = builder.startFrom(nv, packs.packBrand(nv));
t('a save from a pack starts with its stinger, other palettes and presets', start.stinger.art === nv.stinger.art && start.palettes.length === nv.palettes.length - 1 && start.presets === nv.presets);
function serverBuild(version, key, edit = (x) => x, stinger = { art: 'inkSteel.panels', ms: 1100, cutAt: 550 }) {
  const bySlot = Object.fromEntries(SLOTS.map((s, i) => [s, edit(clean(nvScenes)[i], s)]));
  const b = sb.assembleBuild({ slug: 'my-neon', version, key, bySlot, stinger, base: 'neon-vice', category: 'gaming', mood: '', brand: sb.buildBrand(brand.sanitizeBrand(packs.packBrand(nv)), { name: 'Mine', style: 'comic' }, 'my-neon'), palettes: sb.buildPalettes([{ name: 'Ice', colors: { accent: '#00FFFF' } }]), fields, presets: nv.presets });
  if (typeof b === 'string') throw new Error(b);
  const manifest = sb.buildManifest({ slug: 'my-neon', name: 'Mine', version, build: b });
  return { id: `v${version}`, seq: Number(version.split('.')[1]) + 1, version, key, status: 'active', createdAt: '', manifest, scan: {}, frameBase: '' };
}
const v1 = serverBuild('1.0.0', '1'.repeat(32));
const asPack = (versions) => [{ id: 'p1', slug: 'my-neon', name: 'Mine', status: 'active', private: true, kind: 'built', versions, latest: versions[0].id }];
built.registerBuilt(asPack([v1]));
const p1 = packs.packById('my-neon');
t('a built pack is found by id once registered', p1?.version === '1.0.0' && p1.brand.graphics === 'comic' && p1.palettes.map((p) => p.id).join() === 'main,ice');
const setup = clean(packs.packScenes(p1, { values: { channel: '@me' } }));
const own = { ...setup[0], layers: [...setup[0].layers, { ...setup[0].layers[0], id: 'mine1', name: 'My sticker', pack: undefined }] };
const before = clean([own, ...setup.slice(1)]);
const m1 = sb.restyleManifest(v1.manifest);
let m2;
const find = (id, version) => restyle.packManifest(id) ?? (id === 'my-neon' ? (version === '1.0.0' || !m2 ? m1 : m2) : undefined);
t('a setup made in the browser is the pack\'s own to the server', rules.lookChangeProblem(before, before, find) === null, String(rules.lookChangeProblem(before, before, find)));
t('its presets come from the built pack', presets.showPresets(before, packs.packBrand(p1)).pack?.id === 'my-neon');

const v2 = serverBuild('1.1.0', '2'.repeat(32), (s, slot) => (slot === 'brb' ? { ...s, layers: s.layers.map((l) => (l.name === 'Sign' ? { ...l, props: { ...l.props, title: 'Back in five', subtitle: 'Back in ten' } } : l)) } : s));
m2 = sb.restyleManifest(v2.manifest);
built.registerBuilt(asPack([v2, v1]));
const info = look.readLook(before, packs.packBrand(p1));
t('"Update to 1.1.0" is offered', info.update === '1.1.0' && info.version === '1.0.0', JSON.stringify({ u: info.update, v: info.version }));
const intent = rules.readIntent({ mode: 'update', packId: 'my-neon', version: '1.1.0' }, find);
const kept = restyle.updatedWords(m1, intent.pack, before);
t('an update keeps only the words the creator typed', kept.channel === '@me' && !('brb' in kept), JSON.stringify(kept));
const upd = clean(restyle.restyleScenes(before, intent.pack, kept, 'update').scenes);
const brb = upd.find((s) => s.pack?.slot === 'brb');
t('the update passes, brings the new words and keeps the creator\'s layer', rules.lookChangeProblem(before, upd, find) === null && brb.layers.some((l) => l.props.title === 'Back in five' && l.props.subtitle === 'Back in ten') && upd[0].layers.some((l) => l.name === 'My sticker'), String(rules.lookChangeProblem(before, upd, find)));
const preview = look.restyle(before, packs.packBrand(p1), packs.packById('my-neon'), { values: look.updatedWords(built.builtAt('my-neon', '1.0.0'), packs.packById('my-neon'), before) }, 'update');
t('the browser preview of the update matches the server', JSON.stringify(clean(preview.scenes).map((s) => s.layers.map((l) => [l.pack?.key, l.props.title, l.props.subtitle, l.props.text]))) === JSON.stringify(upd.map((s) => s.layers.map((l) => [l.pack?.key, l.props.title, l.props.subtitle, l.props.text]))));

// 4. A video stinger.
const vid = serverBuild('1.2.0', '3'.repeat(32), (x) => x, { file: 'assets/st.webm', ms: 1000, cutAt: 400 });
const vp = built.builtPack(vid);
const made = clean(packs.packScenes(vp, {}));
t('a video stinger plays the pack\'s own file in the browser and on the server', made.every((s) => s.transition.src === `@pack/${'3'.repeat(32)}/assets/st.webm` && !s.transition.art) && JSON.stringify(made[0].transition) === JSON.stringify(sb.restyleManifest(vid.manifest).scenes[0].transition));

console.log(fail ? `\n${fail} builder check(s) failed` : '\nall builder checks passed');
process.exit(fail ? 1 : 0);
