// Run: node lib/packs/__checks__/look.check.mjs  (bundles lib/packs/look.ts and the backend look rules with esbuild first)
// Changing a setup's look (docs/THEME_PACKS.md section 4, lib/packs/look.ts + backend utils/packLookRules.ts):
// apply a pack to a setup without one, switch pack (the creator's own layers and scenes stay byte for byte,
// pack layers are replaced, the new stinger is set), palette and words changes, detach on move and delete in
// the scene editor, an update that leaves detached layers alone, reset to pack, and the server guard that
// refuses anything beyond pack-owned parts (what a producer could send from the Show panel).
import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'node_modules', '.cue-check');
const bundle = (src, name) => { const out = path.join(dir, name); execSync(`npx --no-install esbuild "${src}" --bundle --platform=node --format=esm --outfile="${out}" --log-level=error`, { cwd: root }); return out; };
const look = await import(bundle('lib/packs/look.ts', 'pack-look.mjs'));
const packs = await import(bundle('lib/packs/index.ts', 'packs-look-index.mjs'));
const rules = await import(bundle('../backend/src/utils/packLookRules.ts', 'pack-look-rules.mjs'));
const schema = await import(bundle('../backend/src/utils/sceneSchema.ts', 'scene-schema-look.mjs'));
const brandSchema = await import(bundle('../backend/src/utils/brandSchema.ts', 'brand-schema-look.mjs'));
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const clone = (x) => JSON.parse(JSON.stringify(x));
/** What the server stores: scenes after sanitizeScenes. */
const saved = (scenes) => { const s = schema.sanitizeScenes(clone(scenes)); if (typeof s === 'string') throw new Error(s); return s; };
const guard = (before, after) => rules.lookChangeProblem(saved(before), saved(after));

const NV = packs.packById('neon-vice');
// A second pack for the switch: the same art under another id, colours and words (pack content is not edited here).
const OTHER = { ...NV, id: 'check-dawn', name: 'Check Dawn', version: '1.0.0', brand: { ...NV.brand, name: 'Check Dawn', pack: 'check-dawn', colors: { ...NV.brand.colors, accent: '#E0B040', background: '#101820' } }, palettes: [{ id: 'day', name: 'Day', colors: {} }, { id: 'ink', name: 'Ink', colors: { accent: '#202020' } }] };

// 1. Tags: every pack scene and layer is tagged, and the server keeps the tags.
const made = packs.packScenes(NV, { palette: 'dusk', values: { channel: '@me' } });
t('pack scenes carry pack, slot and version', made.every((s) => s.pack?.id === 'neon-vice' && s.pack.version === NV.version && s.pack.slot));
t('every pack layer has a key', made.every((s) => s.layers.every((l) => l.pack?.key)));
t('the server keeps scene and layer tags', JSON.stringify(saved(made).map((s) => [s.pack, s.layers.map((l) => l.pack)])) === JSON.stringify(made.map((s) => [s.pack, s.layers.map((l) => l.pack)])));

// The creator's own scene and an own layer inside a pack scene.
const own = { id: 'own1', name: 'Interview', hotkey: '9', layers: [{ id: 'mine', type: 'text', name: 'My note', x: 5, y: 5, w: 20, h: 5, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: { text: 'Hi', size: 3, color: '#ffffff' } }] };
const live = made.find((s) => s.pack.slot === 'live');
const myText = { ...own.layers[0], id: 'mytext', name: 'Sponsor' };
const setup = saved([...made.map((s) => (s === live ? { ...s, layers: [...s.layers, myText] } : s)), own]);
const brand = { ...packs.packBrand(NV, { palette: 'dusk' }), logo: '/api/setups/assets/logo.png', handles: { x: 'me' } };
const info = look.readLook(setup, brand);
t('readLook: pack, version, palette and words', info.pack?.id === 'neon-vice' && info.version === NV.version && info.palette === 'dusk' && info.values.channel === '@me' && !info.update);

// 2. Apply to a setup with no pack: the five pack scenes are added, the own scene stays.
const applied = look.restyle([own], null, NV, { palette: 'ultraviolet' }, 'change');
t('apply adds every slot', applied.summary.added.length === 5 && applied.scenes.length === 6 && applied.summary.untouched.join() === 'Interview');
t('apply: guard allows it', guard([own], applied.scenes) === null, guard([own], applied.scenes) ?? '');
t('apply: added hotkeys do not clash', new Set(applied.scenes.map((s) => s.hotkey).filter(Boolean)).size === applied.scenes.filter((s) => s.hotkey).length);

// 3. Switch pack: pack layers replaced, own layers and scenes exactly kept, the new stinger set, words kept.
const sw = look.restyle(setup, brand, OTHER, { palette: 'day', values: info.values }, 'change');
const swLive = sw.scenes.find((s) => s.id === live.id);
t('switch: every pack scene restyled, own scene untouched', sw.summary.restyled.length === 5 && sw.summary.untouched.join() === 'Interview');
t('switch: own layer kept byte for byte', JSON.stringify(swLive.layers.find((l) => l.id === 'mytext')) === JSON.stringify(setup.find((s) => s.id === live.id).layers.find((l) => l.id === 'mytext')));
t('switch: scene ids, names and keys kept', sw.scenes.every((s, i) => s.id === setup[i].id && s.name === setup[i].name && s.hotkey === setup[i].hotkey));
t('switch: pack tags now name the new pack', sw.scenes.filter((s) => s.pack).every((s) => s.pack.id === 'check-dawn' && s.pack.version === '1.0.0'));
t('switch: brand is the new pack with the creator\'s logo and handles', sw.brand.pack === 'check-dawn' && sw.brand.colors.accent === '#E0B040' && sw.brand.logo === brand.logo && sw.brand.handles.x === 'me');
t('switch: the creator\'s words carried over', look.fieldValues(OTHER, sw.scenes).channel === '@me');
t('switch: guard allows it', guard(setup, sw.scenes) === null, guard(setup, sw.scenes) ?? '');
const kitBefore = brandSchema.sanitizeBrand(brand);
t('switch is a pack switch (needs a confirm on air)', rules.isPackSwitch({ scenes: saved(setup), brand: kitBefore }, { scenes: saved(sw.scenes), brand: brandSchema.sanitizeBrand(sw.brand) }));

// 4. Palette and words: no pack switch, scenes unchanged or only pack words.
const pal = look.lookBrand(NV, 'sunburst', brand);
t('palette: same pack, new colours, fonts and logo kept', pal.pack === 'neon-vice' && pal.colors.accent === NV.palettes.find((p) => p.id === 'sunburst').colors.accent && pal.logo === brand.logo && pal.fonts.heading === brand.fonts.heading);
t('palette is not a pack switch', !rules.isPackSwitch({ scenes: saved(setup), brand: kitBefore }, { scenes: saved(setup), brand: brandSchema.sanitizeBrand(pal) }));
t('palette read back', look.readLook(setup, pal).palette === 'sunburst' && look.readLook(setup, { ...pal, colors: { ...pal.colors, accent: '#123456' } }).palette === null);
const worded = look.writeFields(setup, NV, { ...info.values, channel: '@newname' });
t('words land in every targeted pack layer', look.fieldValues(NV, worded).channel === '@newname' && worded.filter((s) => s.layers.some((l) => l.props.text === '@newname')).length === 3);
t('words: guard allows it', guard(setup, worded) === null);
t('server keeps the brand pack through sanitizeBrand', brandSchema.sanitizeBrand(pal).pack === 'neon-vice');

// 5. Detach in the scene editor: moving and deleting pack layers.
const sky = setup.find((s) => s.pack.slot === 'startingSoon');
const sign = sky.layers.find((l) => l.pack.key === 'Sign');
const bar = sky.layers.find((l) => l.pack.key === 'Channel');
const moved = setup.map((s) => (s.id !== sky.id ? s : { ...s, layers: s.layers.filter((l) => l.id !== bar.id).map((l) => (l.id === sign.id ? { ...l, x: l.x + 10 } : l)) }));
const detached = look.markDetached(setup, moved);
const dSky = detached.find((s) => s.id === sky.id);
t('a moved pack layer is marked edited', dSky.layers.find((l) => l.id === sign.id).pack.edited === true);
t('a deleted pack layer is listed as removed', JSON.stringify(dSky.pack.removed) === JSON.stringify(['Channel']));
t('a words-only edit does not detach', look.markDetached(setup, worded) === worded);
const dInfo = look.readLook(detached, brand);
t('readLook lists edited and removed', dInfo.edited.length === 1 && dInfo.edited[0].layerId === sign.id && dInfo.removed === 1);
const savedDetached = saved(detached);
t('the server keeps edited and removed', savedDetached.find((s) => s.id === sky.id).pack.removed[0] === 'Channel' && savedDetached.find((s) => s.id === sky.id).layers.find((l) => l.id === sign.id).pack.edited === true);

// 6. Update to a newer version: detached layers stay, removed ones stay removed.
const NV2 = { ...NV, version: '9.0.0' };
const uInfo = look.readLook(savedDetached, brand);
t('no update offered at the same version', !uInfo.update);
const up = look.restyle(savedDetached, brand, NV2, { values: uInfo.values }, 'update');
const upSky = up.scenes.find((s) => s.id === sky.id);
t('update: version bumped on pack scenes', up.scenes.filter((s) => s.pack).every((s) => s.pack.version === '9.0.0'));
t('update: the moved layer is exactly as the creator left it', JSON.stringify(upSky.layers.find((l) => l.id === sign.id)) === JSON.stringify(savedDetached.find((s) => s.id === sky.id).layers.find((l) => l.id === sign.id)));
t('update: one Sign only (the pack does not add its own back)', upSky.layers.filter((l) => l.pack?.key === 'Sign').length === 1);
t('update: the deleted layer is not brought back', !upSky.layers.some((l) => l.pack?.key === 'Channel') && upSky.pack.removed?.[0] === 'Channel');
t('update keeps the creator\'s colours', up.brand === brand);
t('update: guard allows it', guard(savedDetached, up.scenes) === null, guard(savedDetached, up.scenes) ?? '');

// 7. Reset to pack and bring back.
const reset = look.resetLayer(savedDetached, sky.id, sign.id, uInfo.values);
const rSign = reset.find((s) => s.id === sky.id).layers.find((l) => l.id === sign.id);
t('reset to pack: back in the pack\'s place, pack-owned again', rSign.x === sign.x && !rSign.pack.edited);
t('reset is not marked edited again by the editor', look.markDetached(savedDetached, reset).find((s) => s.id === sky.id).layers.find((l) => l.id === sign.id).pack.edited !== true);
const back = look.restoreRemoved(savedDetached, uInfo.values);
t('bring back restores deleted pack layers', back.find((s) => s.id === sky.id).layers.some((l) => l.pack?.key === 'Channel') && !back.find((s) => s.id === sky.id).pack.removed);

// 8. Switching to another pack after a move: the old pack's moved layer is replaced too (no second sign).
const sw2 = look.restyle(savedDetached, brand, OTHER, { palette: 'day', values: uInfo.values }, 'change');
const sw2Sky = sw2.scenes.find((s) => s.id === sky.id);
t('switch replaces a moved pack layer: one Sign, in the new pack', sw2Sky.layers.filter((l) => l.name === 'Sign').length === 1 && !sw2Sky.layers.some((l) => l.id === sign.id && l.x === sign.x + 10) && sw2.summary.replacedEdited === 1);
t('switch after a move: guard allows replacing the old pack layer', guard(savedDetached, sw2.scenes) === null, guard(savedDetached, sw2.scenes) ?? '');
const keepOwn = sw2.scenes.map((s) => (s.id !== sky.id ? s : { ...s, layers: [...s.layers, { ...myText, id: 'own-in-sky' }] }));
t('guard: still refuses a stray own layer under a pack change', /only add pack layers/.test(guard(savedDetached, keepOwn) ?? ''));

// 9. The guard refuses more than a look change.
const tamperOwn = sw.scenes.map((s) => (s.id !== live.id ? s : { ...s, layers: s.layers.map((l) => (l.id === 'mytext' ? { ...l, x: 50 } : l)) }));
t('guard: refuses a change to the creator\'s layer', /your own layer/.test(guard(setup, tamperOwn) ?? ''));
t('guard: refuses dropping a scene', /cannot remove/.test(guard(setup, sw.scenes.filter((s) => s.id !== 'own1')) ?? ''));
t('guard: refuses renaming a scene', /rename/.test(guard(setup, sw.scenes.map((s) => (s.id === 'own1' ? { ...s, name: 'X' } : s))) ?? ''));
const stray = sw.scenes.map((s) => (s.id !== live.id ? s : { ...s, layers: [...s.layers, { ...myText, id: 'stray' }] }));
t('guard: refuses adding a non-pack layer', /only add pack layers/.test(guard(setup, stray) ?? ''));
const retag = sw.scenes.map((s) => (s.id !== live.id ? s : { ...s, layers: s.layers.map((l) => (l.id === 'mytext' ? { ...l, pack: { key: 'Sponsor' } } : l)) }));
t('guard: refuses turning the creator\'s layer into a pack layer', /your own layer/.test(guard(setup, retag) ?? ''));
t('guard: refuses an added scene that is not a pack scene', /only add pack scenes/.test(guard(setup, [...setup, { ...own, id: 'sneak' }]) ?? ''));

// 10. Brand rules on the server.
const merged = rules.mergeLookBrand(kitBefore, brandSchema.sanitizeBrand({ ...sw.brand, logo: '' }), true);
t('Show panel keeps the creator\'s logo and handles', merged.logo === kitBefore.logo && merged.handles.x === 'me' && merged.pack === 'check-dawn');
t('a pack kit used only here is reused', rules.reuseBrand({ pack: 'neon-vice' }, false, 'check-dawn') && !rules.reuseBrand({ pack: 'neon-vice' }, true, 'check-dawn') && rules.reuseBrand({ pack: 'neon-vice' }, true, 'neon-vice') && !rules.reuseBrand({}, false, 'neon-vice'));
t('versions compare', look.newerVersion('0.10.0', '0.9.9') && !look.newerVersion('1.0.0', '1.0.0') && look.newerVersion('1.0.1', '1.0.0'));

console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail ? 1 : 0);
