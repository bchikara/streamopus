// Run: node lib/packs/__checks__/look.check.mjs  (bundles lib/packs/look.ts and the backend look rules with esbuild first)
// Changing a setup's look (docs/THEME_PACKS.md section 4, lib/packs/look.ts + backend utils/packLookRules.ts):
// apply a pack to a setup without one, switch pack (the creator's own layers and scenes stay byte for byte,
// pack layers are replaced, the new stinger is set), palette and words changes, detach on move and delete in
// the scene editor, an update that leaves detached layers alone, reset to pack; then the server side
// (backend utils/packRestyle.ts + packLookRules.ts): it builds the same restyle from its own manifest, reads only
// the creator's choice, and its guard refuses forged pack layers, transitions, nested scenes and placements.
import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'node_modules', '.cue-check');
const bundle = (src, name) => { const out = path.join(dir, name); execSync(`npx --no-install esbuild "${src}" --bundle --platform=node --format=esm --outfile="${out}" --log-level=error`, { cwd: root }); return out; };
const look = await import(bundle('lib/packs/look.ts', 'pack-look.mjs'));
const packs = await import(bundle('lib/packs/index.ts', 'packs-look-index.mjs'));
const rules = await import(bundle('../backend/src/utils/packLookRules.ts', 'pack-look-rules.mjs'));
const server = await import(bundle('../backend/src/utils/packRestyle.ts', 'pack-restyle.mjs'));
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

// 9. The server builds the restyle itself from its manifest; it matches the browser's preview.
const SNV = server.packManifest('neon-vice');
t('the server has every built-in pack at the same version', packs.SHOW_PACKS.every((p) => server.packManifest(p.id)?.version === p.version));
const shape = (scenes) => saved(scenes).map((s) => ({ ...s, id: '', layers: s.layers.map((l) => ({ ...l, id: '' })) }));
const sApplied = server.restyleScenes(saved([own]), SNV, {}, 'change');
const cApplied = look.restyle([own], null, NV, {}, 'change');
t('server and browser build the same apply', JSON.stringify(shape(sApplied.scenes)) === JSON.stringify(shape(cApplied.scenes)));
t('server apply passes its own guard', guard([own], sApplied.scenes) === null, guard([own], sApplied.scenes) ?? '');

// The setup on a retired pack (an id Cue no longer has), with the creator's own layer, then switched to Neon Vice on the server.
const retired = saved(setup).map((s) => (s.pack ? { ...s, pack: { ...s.pack, id: 'retired-pack' }, layers: s.layers.map((l) => (l.pack?.key === 'Sign' && s.pack.slot === 'startingSoon' ? { ...l, x: l.x + 4, pack: { key: 'Sign', edited: true } } : l)) } : s));
const sSwitch = server.restyleScenes(retired, SNV, server.fieldValues(SNV, retired), 'change');
const sLive = sSwitch.scenes.find((s) => s.id === live.id);
t('server switch: own layer kept byte for byte', JSON.stringify(sLive.layers.find((l) => l.id === 'mytext')) === JSON.stringify(retired.find((s) => s.id === live.id).layers.find((l) => l.id === 'mytext')));
t('server switch: one Sign on Starting soon (the moved old one replaced)', sSwitch.scenes.find((s) => s.id === sky.id).layers.filter((l) => l.pack?.key === 'Sign').length === 1);
t('server switch passes its guard', guard(retired, sSwitch.scenes) === null, guard(retired, sSwitch.scenes) ?? '');
t('server switch is a pack switch', rules.isPackSwitch({ scenes: retired, brand: kitBefore }, { scenes: saved(sSwitch.scenes), brand: server.packBrand(SNV) }));

// Update on the server: the setup on an older version, a moved and a deleted layer.
const older = savedDetached.map((s) => (s.pack ? { ...s, pack: { ...s.pack, version: '0.0.1' } } : s));
const sUp = server.restyleScenes(older, SNV, server.fieldValues(SNV, older), 'update');
const sUpSky = sUp.scenes.find((s) => s.id === sky.id);
t('server update keeps the moved layer and does not bring the deleted one back', JSON.stringify(sUpSky.layers.find((l) => l.id === sign.id)) === JSON.stringify(older.find((s) => s.id === sky.id).layers.find((l) => l.id === sign.id)) && !sUpSky.layers.some((l) => l.pack?.key === 'Channel'));
t('server update passes its guard', guard(older, sUp.scenes) === null, guard(older, sUp.scenes) ?? '');
const sWords = server.writeFields(saved(setup), SNV, { channel: '@server' });
t('server words pass the guard', guard(setup, sWords) === null && server.fieldValues(SNV, sWords).channel === '@server');

// 10. Forged results are refused (what a producer could have sent before the server built the scenes).
const swSaved = saved(sSwitch.scenes);
const at = (scenes, id, fn) => scenes.map((s) => (s.id === id ? fn(s) : s));
const web = { ...myText, id: 'evil', type: 'web', name: 'Sign', props: { url: 'https://evil.example/x', widget: '' }, pack: { key: 'Sign' } };
t('guard: refuses a forged pack-tagged browser layer', /not Neon Vice's layer/.test(guard(retired, at(swSaved, live.id, (s) => ({ ...s, layers: [...s.layers, web] }))) ?? ''));
const art = swSaved.find((s) => s.id === sky.id).layers.find((l) => l.pack?.key === 'City sky');
t('guard: refuses a pack layer changed from the manifest', /not Neon Vice's layer/.test(guard(retired, at(swSaved, sky.id, (s) => ({ ...s, layers: s.layers.map((l) => (l.id === art.id ? { ...l, w: 50 } : l)) }))) ?? ''));
t('guard: refuses an unknown key tagged as the pack\'s', /not Neon Vice's layer/.test(guard(retired, at(swSaved, sky.id, (s) => ({ ...s, layers: [...s.layers, { ...art, id: 'x2', pack: { key: 'Billboard' } }] }))) ?? ''));
t('guard: refuses a pack scene with a video stinger', /own transition/.test(guard(retired, at(swSaved, sky.id, (s) => ({ ...s, transition: { type: 'stinger', ms: 1200, src: '/api/setups/assets/evil.webm', cutAt: 600 } }))) ?? ''));
t('guard: refuses a changed transition on a non-pack scene', /not a pack scene/.test(guard(setup, at(saved(setup), 'own1', (s) => ({ ...s, transition: { type: 'cut', ms: 0, src: '', cutAt: 0 } }))) ?? ''));
// Saving drops `nested` (it is rebuilt for the stream), so this one is checked on the raw result.
t('guard: refuses a changed nested scene', /inside it/.test(rules.lookChangeProblem(saved(setup), at(saved(setup), 'own1', (s) => ({ ...s, nested: [{ id: 'n1', name: 'N', layers: [web] }] }))) ?? ''));
t('guard: refuses a pack tag put on a non-pack scene', /not a pack scene/.test(guard(setup, at(saved(setup), 'own1', (s) => ({ ...s, pack: { id: 'neon-vice', slot: 'live', version: SNV.version } }))) ?? ''));
t('guard: refuses moving a layer on a non-pack scene in 9:16', /not a pack scene/.test(guard(setup, at(saved(setup), 'own1', (s) => ({ ...s, vertical: { mine: { x: 10 } } }))) ?? ''));
const ownVertical = at(saved(sWords), live.id, (s) => ({ ...s, square: { mytext: { x: 3 } } }));
t('guard: refuses moving the creator\'s layer in a pack scene in 1:1', /move your own layers/.test(guard(setup, ownVertical) ?? ''));
const packOwnedId = saved(setup).find((s) => s.id === live.id).layers.find((l) => l.pack?.key === 'Live bar').id;
t('guard: allows 9:16 placement of a pack layer', guard(setup, at(saved(sWords), live.id, (s) => ({ ...s, vertical: { [packOwnedId]: { x: 3 } } }))) === null);
t('guard: refuses a changed own layer', /your own layer/.test(guard(setup, at(saved(sWords), live.id, (s) => ({ ...s, layers: s.layers.map((l) => (l.id === 'mytext' ? { ...l, x: 50 } : l)) }))) ?? ''));
t('guard: refuses dropping a scene', /cannot remove/.test(guard(setup, saved(sWords).filter((s) => s.id !== 'own1')) ?? ''));
t('guard: refuses renaming a scene', /rename/.test(guard(setup, at(saved(sWords), 'own1', (s) => ({ ...s, name: 'X' }))) ?? ''));
t('guard: refuses an added scene that is not a pack scene', /only add pack scenes/.test(guard(setup, [...saved(setup), { ...own, id: 'sneak' }]) ?? ''));
t('guard: refuses an added "pack" scene with a forged layer', /not Neon Vice's layer/.test(guard(setup, [...saved(setup), { ...saved(sApplied.scenes).find((s) => s.pack), id: 'sneak2', layers: [web] }]) ?? ''));

// 11. The request is read as a choice only.
t('intent: an unknown pack is refused', typeof rules.readIntent({ mode: 'change', packId: 'evil' }) === 'string');
t('intent: an unknown palette is refused', typeof rules.readIntent({ mode: 'tune', packId: 'neon-vice', palette: 'evil' }) === 'string');
t('intent: another version is refused', /Reload/.test(String(rules.readIntent({ mode: 'update', packId: 'neon-vice', version: '9.9.9' }))));
const read = rules.readIntent({ mode: 'tune', packId: 'neon-vice', scenes: [{ id: 'x' }], fields: { channel: 'x'.repeat(99), nope: 'y' }, colors: { accent: '#123456', text: 'red' } });
t('intent: scenes in the body are ignored, words capped, only known fields and hex colours', typeof read !== 'string' && !('scenes' in read.intent) && read.intent.fields.channel.length === 40 && !('nope' in read.intent.fields) && read.intent.colors.accent === '#123456' && !('text' in read.intent.colors));

// 12. Brand rules on the server.
const tuned = server.lookBrandKit(SNV, { mode: 'tune', packId: 'neon-vice', palette: 'ultraviolet', logo: '/api/setups/assets/evil.png' }, kitBefore, true);
t('Show panel palette: new colours, logo and fonts kept', tuned.colors.accent === SNV.palettes.find((p) => p.id === 'ultraviolet').colors.accent && tuned.logo === kitBefore.logo && tuned.fonts.heading === kitBefore.fonts.heading);
const changed = server.lookBrandKit(SNV, { mode: 'change', packId: 'neon-vice', palette: 'dusk' }, { ...kitBefore, pack: 'retired-pack', name: 'Old' }, true);
t('change: the pack\'s kit with the creator\'s logo and handles', changed.pack === 'neon-vice' && changed.name === 'Neon Vice' && changed.logo === kitBefore.logo && changed.handles.x === 'me');
t('a pack kit used only here is reused', rules.reuseBrand({ pack: 'neon-vice' }, false, 'check-dawn') && !rules.reuseBrand({ pack: 'neon-vice' }, true, 'check-dawn') && rules.reuseBrand({ pack: 'neon-vice' }, true, 'neon-vice') && !rules.reuseBrand({}, false, 'neon-vice'));
t('versions compare', look.newerVersion('0.10.0', '0.9.9') && !look.newerVersion('1.0.0', '1.0.0') && look.newerVersion('1.0.1', '1.0.0') && server.newerVersion('0.10.0', '0.9.9'));

// 13. A change of pack carries only words the creator typed (Neon Vice to Signal, both shipped).
const SIG = packs.packById('signal');
const SSIG = server.packManifest('signal');
const word = (scenes, slot, key, prop) => scenes.find((s) => s.pack?.slot === slot)?.layers.find((l) => l.pack?.key === key)?.props[prop];
const sigDefault = (k) => SIG.fields.find((f) => f.key === k).value;
const untouched = saved(packs.packScenes(NV));
const typed = saved(look.writeFields(packs.packScenes(NV), NV, { ...look.fieldValues(NV, packs.packScenes(NV)), channel: '@mine', starting: 'Doors open soon' }));
for (const [side, carry, restyleTo] of [
  ['browser', (sc) => look.carriedWords(NV, SIG, sc), (sc, v) => look.restyle(sc, null, SIG, { values: v }, 'change').scenes],
  ['server', (sc) => server.carriedWords(SNV, SSIG, sc), (sc, v) => server.restyleScenes(sc, SSIG, v, 'change').scenes],
]) {
  t(`${side}: untouched Neon Vice words are not carried`, Object.keys(carry(untouched)).length === 0, JSON.stringify(carry(untouched)));
  const fresh = restyleTo(untouched, carry(untouched));
  t(`${side}: Signal shows its own default words after the switch`, word(fresh, 'startingSoon', 'Sign', 'subtitle') !== 'The city wakes up' && ['startingSoon', 'brb'].every((slot) => word(fresh, slot, 'Ticker', 'text') === sigDefault('ticker')) && look.fieldValues(SIG, fresh).starting === sigDefault('starting'));
  const words = carry(typed);
  t(`${side}: typed words and the handle are carried`, words.channel === '@mine' && words.starting === 'Doors open soon' && !('brb' in words) && !('ticker' in words), JSON.stringify(words));
  const moved = restyleTo(typed, words);
  t(`${side}: the handle and typed line land in Signal`, look.fieldValues(SIG, moved).channel === '@mine' && look.fieldValues(SIG, moved).starting === 'Doors open soon' && look.fieldValues(SIG, moved).brb === sigDefault('brb'));
}
t('a retired pack carries nothing; the same pack carries every word', Object.keys(server.carriedWords(undefined, SSIG, typed)).length === 0 && server.carriedWords(SNV, SNV, typed).starting === 'Doors open soon');

console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail ? 1 : 0);
