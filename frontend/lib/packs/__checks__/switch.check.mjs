// Run: node lib/packs/__checks__/switch.check.mjs  (bundles the modules with esbuild first)
// The show-pack gaps closed in docs/THEME_PACKS.md 14, browser and server together:
// 1. "Save as pack" lists: new palettes, named words and preset lines the browser sends are what the server keeps
//    (backend utils/packBuildRequest.ts, packBuild.ts); a word whose layer left its screen is dropped; field keys are unique.
// 2. "Change pack" to an imported pack: the browser's preview (lib/packs/importedScenes.ts importedPack + look.ts restyle)
//    builds the same scenes as the server (backend utils/packImported.ts + packRestyle.ts), the result passes the look
//    rules, and a forged theme key fails them; look, builder and slot-less packs are not offered.
// 3. Imported presets: a setup made from an imported pack (tagged by a change, or by "Use" in the gallery) gives the
//    Show panel that pack's own moments, lower thirds and ticker lines.
// 4. The session registry wins over the viewer's own: a producer sees the host's pack under a shared id.
// 5. docs/THEME_PACKS.md 15: "Live, no camera" is one of the pack's scenes for "Use" and a change alike; an imported
//    pack's palettes (its theme layers' prop) agree browser and server and pass the rules, an unknown one fails;
//    a setup made by the old browser "Use" is tagged by the server's repair and then changes pack cleanly both ways.
// 6. docs/THEME_PACKS.md 17: a scene left from a pack the workspace no longer has (removed or turned off) is the
//    creator's own while unchanged: look changes pass around it, a change to it is still refused; readLook ignores it;
//    Change pack's review says an imported pack's screens draw the look, never "Colours and fonts become".
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'node_modules', '.cue-check');
fs.mkdirSync(dir, { recursive: true });
const entry = path.join(dir, 'switch-entry.ts');
fs.writeFileSync(entry, [
  `export * as packs from '${path.join(root, 'lib/packs/index.ts')}';`,
  `export * as built from '${path.join(root, 'lib/packs/built.ts')}';`,
  `export * as builder from '${path.join(root, 'lib/packs/builder.ts')}';`,
  `export * as look from '${path.join(root, 'lib/packs/look.ts')}';`,
  `export * as presets from '${path.join(root, 'lib/packs/presets.ts')}';`,
  `export * as imp from '${path.join(root, 'lib/packs/importedScenes.ts')}';`,
  `export * as req from '${path.join(root, '../backend/src/utils/packBuildRequest.ts')}';`,
  `export * as sb from '${path.join(root, '../backend/src/utils/packBuild.ts')}';`,
  `export * as si from '${path.join(root, '../backend/src/utils/packImported.ts')}';`,
  `export * as schema from '${path.join(root, '../backend/src/utils/sceneSchema.ts')}';`,
  `export * as rules from '${path.join(root, '../backend/src/utils/packLookRules.ts')}';`,
  `export * as restyle from '${path.join(root, '../backend/src/utils/packRestyle.ts')}';`,
  `export * as repair from '${path.join(root, '../backend/src/utils/packUseRepair.ts')}';`,
].join('\n'));
const out = path.join(dir, 'switch.mjs');
execSync(`npx --no-install esbuild "${entry}" --bundle --platform=node --format=esm --outfile="${out}" --log-level=error --alias:@=${root}`, { cwd: root });
const { packs, built, builder, look, presets, imp, req, sb, si, schema, rules, restyle, repair } = await import(out);

let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const clean = (s) => { const r = schema.sanitizeScenes(s); if (typeof r === 'string') throw new Error(r); return r; };

// 1. The save sheet's lists.
const blank = builder.blankScenes();
const slots = builder.defaultSlots(blank);
const words = builder.wordLayers(blank[0]);
t('a screen offers its words with the server\'s keys', words.length === 1 && words[0].key === 'Title' && words[0].prop === 'text', JSON.stringify(words));
const k1 = builder.fieldKey('Title', []), k2 = builder.fieldKey('Title', [{ key: k1 }]);
t('field keys are unique and fit the server\'s rule', k1 === 'title' && k2 === 'title-2' && /^[\w-]{1,40}$/.test(k2));
const asked = [
  { key: k1, label: 'Opening line', max: 80, targets: [{ slot: 'startingSoon', layer: 'Title', prop: 'text' }] },
  { key: k2, label: 'Gone', max: 80, targets: [{ slot: 'brb', layer: 'Nope', prop: 'text' }] },
];
const live = builder.liveFields(asked, blank, slots);
t('a word whose layer is not on its screen is dropped', live.length === 1 && live[0].label === 'Opening line');
const presetsIn = builder.cleanPresets({ lowerThirds: [{ title: ' Host ', subtitle: 'Says hi' }, { title: '', subtitle: 'untitled' }], moments: ['Clutch', ' '], ticker: ['Line one'] });
const body = { name: 'Mine', stinger: { art: 'neonVice.slash' }, style: 'neon', fields: live, presets: presetsIn,
  palettes: [{ name: 'Ice', colors: { accent: '#00ffff', background: '#001122' } }, { name: 'Ember', colors: { accent: '#ff5500' } }] };
const ask = req.readBuildAsk(body);
t('the server keeps the new palettes', typeof ask !== 'string' && ask.palettes.map((p) => p.name).join() === 'Ice,Ember');
t('the server keeps the named words', typeof ask !== 'string' && ask.fields.length === 1 && ask.fields[0].label === 'Opening line');
t('the server keeps the preset lines, untitled lower thirds and empty lines left out', typeof ask !== 'string' && ask.presets.lowerThirds.length === 1 && ask.presets.lowerThirds[0].title === 'Host' && ask.presets.moments.join() === 'Clutch' && ask.presets.ticker.join() === 'Line one');
const pal = sb.buildPalettes(ask.palettes);
t('the palettes become Main plus the two, each with its colours', pal.map((p) => p.id).join() === 'main,ice,ember' && pal[1].colors.background === '#001122');
const tagged = Object.fromEntries(['startingSoon', 'live', 'brb', 'ending', 'offline'].map((s, i) => [s, sb.tagBuildScene('my-x', '1.0.0', s, clean(blank)[i], { type: 'fade', ms: 300, src: '', cutAt: 500 }, String(i + 1))]));
const f = sb.buildFields(ask.fields, Object.values(tagged));
t('the server ties the word to the layer the browser picked', f.length === 1 && f[0].value === 'Starting soon' && f[0].targets[0].layer === 'Title');

// 2. Change to an imported pack.
const KEY = 'a'.repeat(32);
const manifest = {
  format: 1, id: 'night-shift', name: 'Night Shift', version: '1.1.0', legal: 'Mine.', contract: 'cue-widget-1', accent: '#FF2D9A', tokens: { ink: '#101018', paper: '#F5F5F5' }, palettes: ['dusk'],
  copy: {}, webcam: { x: 1500, y: 700, width: 380, height: 300 }, chatSlot: null, moments: ['Clutch play', 'GG'], lowerThirds: [{ title: 'Night Shift', subtitle: 'Live now' }], ticker: ['Thanks for the raid'],
  css: [], options: {}, slots: { startingSoon: { entry: 'a.html', overlay: false }, live: { entry: 'b.html', overlay: true }, liveNoCam: { entry: 'c.html', overlay: true }, brb: { entry: 'd.html', overlay: false } },
  stinger: { file: 'exports/stinger.webm', cutAt: 600, ms: 1400 }, fallback: { still: 'plates/still.png' },
};
const version = { id: 'v1', seq: 2, version: '1.1.0', key: KEY, status: 'active', createdAt: '', manifest, frameBase: '' };
const showPack = imp.importedPack(version);
const serverPack = si.importedRestyleManifest(manifest, KEY);
t('the imported pack becomes a ShowPack with every screen it has, "Live, no camera" too', showPack && packs.packScenes(showPack, {}).map((s) => s.pack.slot).join() === 'startingSoon,live,liveNoCam,brb' && serverPack.scenes.map((s) => s.pack.slot).join() === 'startingSoon,live,liveNoCam,brb');
const nv = packs.packById('neon-vice');
const before = clean(packs.packScenes(nv, {}));
const preview = look.restyle(before, packs.packBrand(nv), showPack, {}, 'change');
const find = (id) => restyle.packManifest(id) ?? (id === 'night-shift' ? serverPack : undefined);
const intent = rules.readIntent({ mode: 'change', packId: 'night-shift' }, find);
const server = clean(restyle.restyleScenes(before, intent.pack, {}, 'change').scenes);
const shape = (scenes) => JSON.stringify(scenes.map((s) => [s.name, s.pack, s.transition, s.layers.map((l) => [l.type, l.name, l.pack, l.props, l.x, l.y, l.w, l.h])]));
t('the browser preview builds the server\'s scenes', shape(clean(preview.scenes)) === shape(server));
t('the server result passes the look rules', rules.lookChangeProblem(before, server, find) === null, String(rules.lookChangeProblem(before, server, find)));
const forged = server.map((s) => (s.pack?.id === 'night-shift' ? { ...s, layers: s.layers.map((l) => (l.type === 'theme' ? { ...l, props: { ...l.props, key: 'b'.repeat(32) } } : l)) } : s));
t('a theme layer with another key fails the rules', Boolean(rules.lookChangeProblem(before, forged, find)));
t('a change to the pack makes its "Live, no camera" too', server.filter((s) => s.pack?.slot === 'liveNoCam').length === 1);
t('look, builder and slot-less packs are not offered', !imp.importedPack({ ...version, manifest: { ...manifest, look: { base: 'neon-vice' } } }) && !imp.importedPack({ ...version, manifest: { ...manifest, slots: { liveNoCam: manifest.slots.liveNoCam } } }) && !si.importedRestyleManifest({ ...manifest, slots: {} }, KEY));
t('a bad key is never a server manifest', !si.importedRestyleManifest(manifest, 'not-a-key'));

// 3. Imported presets in the Show panel.
const pack = { id: 'p1', slug: 'night-shift', name: 'Night Shift', status: 'active', private: true, kind: 'imported', versions: [version], latest: 'v1' };
built.registerBuilt([pack]);
const fromChange = presets.showPresets(server, null);
t('a setup switched to an imported pack gets its presets', fromChange.pack?.id === 'night-shift' && fromChange.moments.join() === 'Clutch play,GG' && fromChange.ticker[0] === 'Thanks for the raid');
built.registerBuilt([]);
const used = clean(imp.importedScenes(version));
const fromUse = presets.showPresets(used, null, [pack]);
t('a setup made with "Use" finds the pack by its theme key', fromUse.pack?.name === 'Night Shift' && fromUse.lowerThirds[0]?.title === 'Night Shift');
t('without the session\'s packs it stays generic', presets.showPresets(used, null, []).pack === null);

// 4. The session's packs come first.
const mine = { ...pack, id: 'p9', name: 'Mine', versions: [{ ...version, key: 'c'.repeat(32), manifest: { ...manifest, name: 'Mine' } }], latest: 'v1' };
built.registerBuilt([mine]);
built.registerSessionPacks([pack]);
t('the host\'s pack wins over the viewer\'s own of the same id', packs.packById('night-shift')?.imported?.key === KEY && built.sessionEntries().length === 1);

// 5. Palettes, "Live, no camera" and the repair of an old "Use" setup.
const palettes = { ...manifest, palettes: ['dusk', 'noon'] };
const pv = { ...version, manifest: palettes };
const pShow = imp.importedPack(pv), pServer = si.importedRestyleManifest(palettes, KEY);
const pFind = (id, v) => restyle.packManifest(id) ?? (id === 'night-shift' && (!v || v === pServer.version) ? pServer : undefined);
t('the browser offers the imported pack\'s palettes by id', pShow.palettes.map((p) => p.id).join() === 'dusk,noon' && pServer.palettes.map((p) => p.id).join() === 'dusk,noon');
const pIntent = rules.readIntent({ mode: 'change', packId: 'night-shift', palette: 'noon' }, pFind);
t('the server reads a palette of the pack\'s own', typeof pIntent !== 'string' && pIntent.intent.palette === 'noon');
t('an unknown palette is refused', typeof rules.readIntent({ mode: 'change', packId: 'night-shift', palette: 'evil' }, pFind) === 'string');
const pServerScenes = clean(restyle.withThemePalette(restyle.restyleScenes(before, pServer, {}, 'change').scenes, pServer, 'noon'));
const pPreview = clean(look.restyle(before, packs.packBrand(nv), pShow, { palette: 'noon' }, 'change').scenes);
t('browser and server put the chosen palette on every theme layer', shape(pPreview) === shape(pServerScenes) && pServerScenes.flatMap((s) => s.layers).filter((l) => l.type === 'theme').every((l) => l.props.palette === 'noon'));
t('a palette of the pack\'s own passes the rules', rules.lookChangeProblem(before, pServerScenes, pFind) === null, String(rules.lookChangeProblem(before, pServerScenes, pFind)));
const badPal = pServerScenes.map((s) => ({ ...s, layers: s.layers.map((l) => (l.type === 'theme' ? { ...l, props: { ...l.props, palette: 'evil' } } : l)) }));
t('a palette the pack does not have fails the rules', Boolean(rules.lookChangeProblem(pServerScenes, badPal, pFind)));
t('readLook reads the palette off the theme layers', (() => { built.registerSessionPacks([]); built.registerBuilt([{ ...pack, versions: [pv] }]); const r = look.readLook(pServerScenes, null).palette; built.registerBuilt([]); return r === 'noon'; })());
const kept = clean(restyle.withThemePalette(restyle.restyleScenes(pServerScenes, pServer, {}, 'update').scenes, pServer, restyle.themePalette(pServer, pServerScenes)));
t('an update keeps the palette the screens use', kept.flatMap((s) => s.layers).filter((l) => l.type === 'theme').every((l) => l.props.palette === 'noon'));

const oldUse = clean(imp.importedScenes(pv, 'noon'));
const versions = [{ slug: 'night-shift', key: KEY, pack: pServer }];
const fixed = repair.tagUseScenes(oldUse, versions);
t('an old "Use" setup has untagged scenes the repair finds', repair.untaggedThemeKeys(oldUse).join() === KEY && Boolean(fixed));
const tagged2 = fixed ? clean(fixed.scenes) : [];
t('the repair tags every scene and layer as the server builds them', tagged2.length === 4 && tagged2.every((s) => s.pack?.id === 'night-shift' && s.pack.version === '1.1.0' && s.layers.every((l) => l.pack && !l.pack.edited)));
const fromServer = clean(restyle.withThemePalette(restyle.freshScenes(pServer, {}), pServer, 'noon'));
const tagOnly = (scenes) => JSON.stringify(scenes.map((s) => [s.name, s.hotkey, s.pack, s.transition, s.layers.map((l) => [l.type, l.name, l.pack, l.props])]));
t('the repaired scenes equal what the server\'s "Use" makes (but ids)', tagOnly(tagged2) === tagOnly(fromServer));
t('the repair changes nothing visible', JSON.stringify(oldUse.map((s) => s.layers.map((l) => ({ ...l, pack: undefined })))) === JSON.stringify(tagged2.map((s) => s.layers.map((l) => ({ ...l, pack: undefined })))));
t('a second repair finds nothing', repair.tagUseScenes(tagged2, versions) === null);
const moved = oldUse.map((s) => (s.id === 'pack-live' ? { ...s, layers: s.layers.map((l) => (l.id === 'host-cam' ? { ...l, x: 1 } : l)) } : s));
const movedFixed = clean(repair.tagUseScenes(moved, versions).scenes);
t('a layer the creator moved is tagged edited', movedFixed.find((s) => s.pack?.slot === 'live').layers.find((l) => l.id === 'host-cam').pack.edited === true);
t('a scene not made by "Use" (other id) or with another key is left alone', repair.tagUseScenes(oldUse.map((s) => ({ ...s, id: `x-${s.id}` })), versions) === null && repair.tagUseScenes(oldUse, [{ ...versions[0], key: 'b'.repeat(32) }]) === null);
const toNv = restyle.restyleScenes(tagged2, restyle.packManifest('neon-vice'), {}, 'change');
const nvScenes = clean(toNv.scenes);
t('after the repair a change to Neon Vice replaces the pack scenes, nothing beside them', nvScenes.length === 6 && nvScenes.filter((s) => s.pack?.id === 'neon-vice').length === 5 && toNv.summary.untouched.join() === 'Live, no camera' && rules.lookChangeProblem(tagged2, nvScenes, pFind) === null);
const backScenes = clean(restyle.withThemePalette(restyle.restyleScenes(nvScenes, pServer, {}, 'change').scenes, pServer, undefined));
t('and back: "Live, no camera" and the four screens are the pack\'s again, no scene added', backScenes.length === 6 && backScenes.filter((s) => s.pack?.id === 'night-shift').length === 4 && rules.lookChangeProblem(nvScenes, backScenes, pFind) === null);

// 6. Leftover scenes of a pack that is gone, and the review line.
const gone = (id) => restyle.packManifest(id);
const tune = clean(restyle.writeFields(nvScenes, restyle.packManifest('neon-vice'), { starting: 'Mine now' }));
t('with the imported pack gone, a Neon Vice look change passes around its leftover "Live, no camera"', rules.lookChangeProblem(nvScenes, tune, gone) === null, String(rules.lookChangeProblem(nvScenes, tune, gone)));
const toSignal = restyle.restyleScenes(nvScenes, restyle.packManifest('signal'), {}, 'change');
const sigScenes = clean(toSignal.scenes);
t('and a change to Signal leaves it untouched and passes', toSignal.summary.untouched.join() === 'Live, no camera' && rules.lookChangeProblem(nvScenes, sigScenes, gone) === null && JSON.stringify(sigScenes.find((s) => s.pack?.slot === 'liveNoCam')) === JSON.stringify(nvScenes.find((s) => s.pack?.slot === 'liveNoCam')), String(rules.lookChangeProblem(nvScenes, sigScenes, gone)));
const touched = nvScenes.map((s) => (s.pack?.slot === 'liveNoCam' ? { ...s, layers: s.layers.map((l) => (l.type === 'theme' ? { ...l, props: { ...l.props, key: 'b'.repeat(32) } } : l)) } : s));
t('changing the leftover scene in a look change is still refused', Boolean(rules.lookChangeProblem(nvScenes, touched, gone)));
const leftoverFirst = [nvScenes.find((s) => s.pack?.slot === 'liveNoCam'), ...nvScenes.filter((s) => s.pack?.slot !== 'liveNoCam')];
t('readLook takes the pack it knows, not a leftover listed first', look.readLook(leftoverFirst, null).packId === 'neon-vice');
t('the review of an imported pack says its screens draw the look', /own screens draw the look in its noon palette/.test(look.lookLine({ name: 'Night Shift', imported: { key: KEY } }, 'noon', false)) && !/Colours and fonts become/.test(look.lookLine({ name: 'Night Shift', imported: { key: KEY } }, 'noon', false)) && !/fonts/.test(look.lookLine({ name: 'Night Shift', imported: { key: KEY } }, undefined, true)));
t('a built-in pack\'s review still names its colours and fonts', look.lookLine({ name: 'Neon Vice' }, 'Dusk', false) === 'Colours and fonts become Neon Vice Dusk. Your logo, handles and words stay.');

console.log(fail ? `\n${fail} switch check(s) failed` : '\nall switch checks passed');
process.exit(fail ? 1 : 0);
