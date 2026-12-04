// Run: node lib/packs/__checks__/presets.check.mjs  (bundles the modules with esbuild first)
// Show panel presets follow the pack (docs/THEME_PACKS.md 8b, lib/packs/presets.ts): a setup made from a pack gives the
// Moment, Lower third and Ticker cards that pack's own words; a plain setup gives Cue's generic ones; a pack switch gives
// the new pack's. The ticker the Show panel fires is drawn in the pack's style (components/stage/packArt/PackTicker.tsx)
// for every pack style, recoloured by the palette, and stays Cue's plain ticker on a plain brand.
// Look export (lib/packs/lookFile.ts): a setup's look as a code-free .cuepack that the server's import reads back
// (backend utils/packManifest.ts) with the same base, palette, colours, fonts and words, and never the logo or handles.
import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'node_modules', '.cue-check');
const bundle = (src, name, extra = '') => { const out = path.join(dir, name); execSync(`npx --no-install esbuild "${src}" --bundle --platform=node --format=esm --outfile="${out}" --log-level=error --jsx=automatic ${extra}`, { cwd: root }); return out; };
const presets = await import(bundle('lib/packs/presets.ts', 'pack-presets.mjs'));
const packs = await import(bundle('lib/packs/index.ts', 'packs-presets-index.mjs'));
const look = await import(bundle('lib/packs/look.ts', 'pack-presets-look.mjs'));
const lookFile = await import(bundle('lib/packs/lookFile.ts', 'pack-look-file.mjs'));
const zip = await import(bundle('../backend/src/utils/packZip.ts', 'pack-zip-presets.mjs'));
const manifest = await import(bundle('../backend/src/utils/packManifest.ts', 'pack-manifest-presets.mjs'));
const widget = await import(bundle('components/stage/WidgetView.tsx', 'widget-view-presets.mjs', '--external:react --external:react-dom --external:next'));
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

// 1. Presets follow the setup's pack.
const plain = presets.showPresets([], null);
t('a setup without a pack gets Cue\'s generic moments and no pack', plain.pack === null && plain.moments.includes('Big moment'));
for (const p of packs.SHOW_PACKS) {
  const scenes = packs.packScenes(p, {});
  const got = presets.showPresets(scenes, packs.packBrand(p));
  t(`${p.name}: the pack's own moments, lower thirds and ticker lines`,
    got.pack?.id === p.id && JSON.stringify(got.moments) === JSON.stringify(p.presets.moments.slice(0, 5))
    && JSON.stringify(got.lowerThirds) === JSON.stringify(p.presets.lowerThirds.slice(0, 5)) && JSON.stringify(got.ticker) === JSON.stringify(p.presets.ticker.slice(0, 5))
    && got.moments.length > 0 && got.lowerThirds.length > 0 && got.ticker.length > 0);
}
const nv = packs.packById('neon-vice'), sg = packs.packById('signal');
const switched = look.restyle(packs.packScenes(nv, {}), packs.packBrand(nv), sg, {}, 'change');
const after = presets.showPresets(switched.scenes, switched.brand);
t('after a pack switch the words are the new pack\'s', after.pack?.id === 'signal' && after.moments[0] === sg.presets.moments[0] && !after.moments.includes(nv.presets.moments[0]));

// 2. The fired ticker in every pack style; plain stays plain; the palette recolours it.
const tickerLayer = { id: 'show-ticker', type: 'widget', name: 'ticker', x: 0, y: 93, w: 100, h: 7, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: true, props: { kind: 'ticker', text: 'Next up: the finals', color: '#ffffff', background: '#0A0A0Acc', size: 2.2, speed: 40 } };
const draw = (brand) => renderToStaticMarkup(createElement(widget.WidgetView, { layer: tickerLayer, edit: false, title: { brand, canvas: { w: 1920, h: 1080 }, asset: (s) => s } }));
for (const p of packs.SHOW_PACKS) {
  const html = draw(packs.packBrand(p));
  t(`${p.name}: the Show panel ticker is drawn in the pack's style`, html.includes('data-pack-ticker=') && html.includes('Next up: the finals'));
  const other = p.palettes[1];
  if (other) t(`${p.name}: another palette recolours it`, draw(packs.packBrand(p, { palette: other.id })) !== html);
}
const plainHtml = draw({ ...packs.packBrand(nv), graphics: undefined });
t('a brand with no pack style keeps Cue\'s plain ticker', !plainHtml.includes('data-pack-ticker') && plainHtml.includes('#0A0A0Acc'));

// 3. Look export: built in the browser, read by the server's import.
const scenes = packs.packScenes(nv, { palette: 'ultraviolet', values: { channel: '@mine' } });
const brand = { ...packs.packBrand(nv, { palette: 'ultraviolet', logo: '/api/setups/assets/ws1/logo.png' }), handles: { youtube: 'secret-handle' }, fonts: { heading: 'Oswald', body: 'Inter' } };
const info = look.readLook(scenes, brand);
const json = lookFile.lookPackJson(info, brand);
const file = lookFile.lookPackZip(json);
const read = zip.readPackZip(Buffer.from(file));
const m = read.ok ? manifest.readManifest(read.files) : null;
t('the look export is one pack.json the server reads as a look pack', read.ok && read.files.length === 1 && m?.ok && m.manifest.contract === 'cue-look-1', m && !m.ok ? m.message : '');
t('with the same base, palette, fonts and words', m?.ok && m.manifest.look.base === 'neon-vice' && m.manifest.look.palette === 'ultraviolet' && m.manifest.look.fonts.heading === 'Oswald' && m.manifest.look.fields.channel === '@mine');
const text = new TextDecoder().decode(file);
t('never the logo, handles or brand name', !/"logo"|logo\.png/.test(text) && !text.includes('secret-handle') && !text.includes('/api/setups/assets'));
const ownColours = { ...brand, colors: { ...brand.colors, accent: '#123456' } };
const own = lookFile.lookPackJson(look.readLook(scenes, ownColours), ownColours);
t('the creator\'s own colours travel token by token', own.look.palette === '' && own.look.colors.accent === '#123456');
t('a setup with no pack has nothing to export', lookFile.lookPackJson(look.readLook([], null), packs.packBrand(nv)) === null);

console.log(fail ? `\n${fail} presets check(s) failed` : '\nall presets checks passed');
process.exit(fail ? 1 : 0);
