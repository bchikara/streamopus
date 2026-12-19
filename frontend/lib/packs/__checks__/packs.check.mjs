// Run: node lib/packs/__checks__/packs.check.mjs  (bundles the packs and the backend scene rules with esbuild first)
// Every built-in show pack (lib/packs, docs/THEME_PACKS.md) against the pack rules: all five scenes, art and
// stinger ids Cue can draw, the server keeps every pack field when it saves the scenes, the Live overlay keeps
// the gameplay centre clear, text is big enough on a phone, colours are tokens, the customise fields land,
// palettes only change known tokens, and no third-party game names or marks in anything the pack shows.
import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'node_modules', '.cue-check');
const bundle = (src, name) => { const out = path.join(dir, name); execSync(`npx --no-install esbuild "${src}" --bundle --platform=node --format=esm --outfile="${out}" --log-level=error`, { cwd: root }); return out; };
const packs = await import(bundle('lib/packs/index.ts', 'packs.mjs'));
const art = await import(bundle('lib/packs/art.ts', 'pack-art.mjs'));
const types = await import(bundle('lib/packs/types.ts', 'pack-types.mjs'));
const schema = await import(bundle('../backend/src/utils/sceneSchema.ts', 'scene-schema.mjs'));
const backArt = await import(bundle('../backend/src/utils/packArt.ts', 'pack-art-backend.mjs'));
const brandSchema = await import(bundle('../backend/src/utils/brandSchema.ts', 'brand-schema.mjs'));
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const same = (a, b) => JSON.stringify([...a]) === JSON.stringify([...b]);
t('art ids mirror the backend', same(art.ART_IDS, backArt.ART_IDS) && same(art.PACK_ARTS, backArt.PACK_ARTS) && same(art.STINGER_ARTS, backArt.STINGER_ARTS) && same(art.WIDGET_STYLES, backArt.WIDGET_STYLES) && same(art.ART_VARIANTS, backArt.ART_VARIANTS));

// The gameplay centre, in percent of 1920x1080: x 400-1400, y 160-800.
const CENTRE = { x1: 400 / 19.2, x2: 1400 / 19.2, y1: 160 / 10.8, y2: 800 / 10.8 };
const hitsCentre = (l) => l.x < CENTRE.x2 && l.x + l.w > CENTRE.x1 && l.y < CENTRE.y2 && l.y + l.h > CENTRE.y1;
/** 22 px on a 1920 canvas, in canvas-width units (cqw) as layer sizes are. */
const MIN_TEXT = 22 / 19.2;
const BANNED = /\b(gta|grand theft|vice city|leonida|rockstar|tsushima|sucker punch|wukong|black myth|phantom blade|a way out|hazelight|samurai jack|sekiro|fromsoftware|nioh|okami|ghost of|jin sakai|marvel|dc comics|spider-?man|batman|borderlands|god of war|kratos|street fighter|mortal kombat|cnn|bbc|bloomberg|sky news|fox news|reuters|espn|joe rogan|late show|tonight show|ted talks?|streamyard|streamlabs|twitch)\b/i;

for (const pack of packs.SHOW_PACKS) {
  const scenes = pack.scenes();
  t(`${pack.id}: fills every slot`, types.PACK_SLOTS.every((s) => scenes[s] && scenes[s].layers.length > 0));
  const built = packs.packScenes(pack);
  t(`${pack.id}: five scenes in run order with hotkeys 1-5`, built.length === 5 && built.map((s) => s.hotkey).join('') === '12345');
  t(`${pack.id}: every scene plays the pack stinger`, built.every((s) => s.transition.type === 'stinger' && art.isStingerArt(s.transition.art) && s.transition.cutAt < s.transition.ms));

  const saved = schema.sanitizeScenes(JSON.parse(JSON.stringify(built)));
  t(`${pack.id}: the server accepts the scenes`, Array.isArray(saved), typeof saved === 'string' ? saved : '');
  if (Array.isArray(saved)) {
    const lost = [];
    built.forEach((s, i) => s.layers.forEach((l, j) => {
      const back = saved[i].layers[j];
      for (const k of ['kind', 'art', 'variant', 'style', 'title', 'subtitle', 'text', 'color', 'accent', 'background', 'font']) if (l.props[k] !== undefined && back.props[k] !== l.props[k]) lost.push(`${s.name}/${l.name}.${k}`);
      if (back.type !== l.type) lost.push(`${s.name}/${l.name}.type`);
    }));
    t(`${pack.id}: the server keeps every pack field`, lost.length === 0, lost.slice(0, 6).join(', '));
    t(`${pack.id}: the server keeps the stinger art`, saved.every((s) => s.transition.art === pack.stinger.art));
  }

  const layers = built.flatMap((s) => s.layers.map((l) => ({ s, l })));
  t(`${pack.id}: every art layer names a piece Cue draws`, layers.filter(({ l }) => l.props.kind === 'art').every(({ l }) => art.isArtId(l.props.art)));
  const live = built[types.PACK_SLOTS.indexOf('live')];
  // Gaming packs keep the game clear of everything; talk packs may put the people there (they are the show), never graphics.
  const content = pack.category === 'talk' ? ['display', 'screen', 'audio', 'desktop', 'grid', 'person'] : ['display', 'screen', 'audio', 'desktop'];
  const background = (l) => l.props.kind === 'art' && art.isDecorArt(l.props.art) && l.x === 0 && l.y === 0 && l.w === 100 && l.h === 100 && l.locked;
  // A frame drawn exactly around a content layer only paints its edges, so it may share that layer's box.
  const sameBox = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
  const framesContent = (l) => /\.frame$/.test(String(l.props.art)) && live.layers.some((o) => content.includes(o.type) && sameBox(o, l));
  const blocking = live.layers.filter((l) => l.visible && !content.includes(l.type) && !background(l) && !framesContent(l) && hitsCentre(l));
  t(`${pack.id}: Live keeps the ${pack.category === 'talk' ? 'centre free of graphics' : 'gameplay centre clear'}`, blocking.length === 0, blocking.map((l) => l.name).join(', '));
  // Audit 2026-12-04 #5: a Live built around a screen gives that frame to the people while nothing is shared (lib/stage/noShare.ts).
  const screens = live.layers.filter((l) => l.type === 'display');
  const keptEmpty = Array.isArray(saved) && saved[types.PACK_SLOTS.indexOf('live')].layers.filter((l) => l.type === 'display').every((l) => l.props.empty === 'people');
  t(`${pack.id}: a Live built around a screen shows the people when nothing is shared`, screens.every((l) => l.props.empty === 'people') && keptEmpty);
  t(`${pack.id}: a gaming Live scene shows the game full screen`, pack.category !== 'gaming' || live.layers.some((l) => l.type === 'display' && l.w === 100 && l.h === 100));
  const small = layers.filter(({ l }) => (l.type === 'text' || (l.type === 'widget' && l.props.kind !== 'art')) && Number(l.props.size) < MIN_TEXT);
  const smallArt = layers.filter(({ l }) => l.props.kind === 'art' && !art.isDecorArt(l.props.art) && Number(l.props.size) * 0.8 < MIN_TEXT);
  t(`${pack.id}: text at least 22 px at 1080p`, small.length === 0 && smallArt.length === 0, [...small, ...smallArt].map(({ s, l }) => `${s.name}/${l.name}`).join(', '));
  const bare = layers.filter(({ l }) => l.props.kind === 'countdown' && !String(l.props.background).startsWith('@'));
  t(`${pack.id}: the countdown has a backing in the pack's colours, so it reads over the art`, bare.length === 0, bare.map(({ s, l }) => `${s.name}/${l.name}`).join(', '));
  const hexColours = layers.filter(({ l }) => ['color', 'accent', 'background', 'textColor', 'stroke'].some((k) => typeof l.props[k] === 'string' && /^#[0-9a-f]{6}$/i.test(l.props[k]) && !/^#0{6}(00)?$/i.test(l.props[k])));
  t(`${pack.id}: colours are brand tokens, so palettes recolour everything`, hexColours.length === 0, hexColours.map(({ s, l }) => `${s.name}/${l.name}`).join(', '));

  const custom = packs.packScenes(pack, { values: Object.fromEntries(pack.fields.map((f) => [f.key, `X-${f.key}`])) });
  const missed = pack.fields.flatMap((f) => f.targets.filter((tg) => custom[types.PACK_SLOTS.indexOf(tg.slot)].layers.find((l) => l.name === tg.layer)?.props[tg.prop] !== `X-${f.key}`).map((tg) => `${f.key}->${tg.slot}/${tg.layer}`));
  t(`${pack.id}: every customise field lands where it says`, missed.length === 0, missed.join(', '));
  t(`${pack.id}: customising never changes layout or art`, JSON.stringify(custom.map((s) => s.layers.map((l) => [l.type, l.x, l.y, l.w, l.h, l.props.art]))) === JSON.stringify(built.map((s) => s.layers.map((l) => [l.type, l.x, l.y, l.w, l.h, l.props.art]))));

  const tokens = new Set(['accent', 'primary', 'background', 'surface', 'text']);
  t(`${pack.id}: palettes only change brand colours`, pack.palettes.every((p) => Object.keys(p.colors).every((k) => tokens.has(k) && /^#[0-9a-f]{6}$/i.test(p.colors[k]))));
  const brand = packs.packBrand(pack, { palette: pack.palettes[1]?.id, brandName: 'Mine' });
  const clean = brandSchema.sanitizeBrand(brand);
  t(`${pack.id}: the brand survives the server (fonts, style, pack id)`, clean.fonts.heading === pack.brand.fonts.heading && clean.graphics === pack.brand.graphics && clean.pack === pack.id && clean.name === 'Mine' && clean.colors.accent === brand.colors.accent);

  const words = JSON.stringify({ name: pack.name, mood: pack.mood, presets: pack.presets, fields: pack.fields, scenes: built.map((s) => [s.name, s.layers.map((l) => [l.name, l.props.title, l.props.subtitle, l.props.text])]) });
  t(`${pack.id}: no third-party game names or studios`, !BANNED.test(words), (words.match(BANNED) ?? [''])[0]);
  t(`${pack.id}: has a legal statement and a version`, pack.legal.length > 20 && /^\d+\.\d+\.\d+$/.test(pack.version));
  const own = pack.stinger.art.split('.')[0];
  t(`${pack.id}: art, stinger and style are all its own`, layers.filter(({ l }) => l.props.kind === 'art').every(({ l }) => String(l.props.art).startsWith(own + '.')) && art.STYLE_ART[pack.brand.graphics] === own);
  t(`${pack.id}: a category, three palettes, presets and the handle field`, ['gaming', 'talk'].includes(pack.category) && pack.palettes.length === 3 && pack.presets.lowerThirds.length > 0 && pack.presets.moments.length > 0 && pack.fields.some((f) => f.key === 'channel'));
  t(`${pack.id}: fonts are on Cue's loadable list`, brandSchema.FONTS.includes(pack.brand.fonts.heading) && brandSchema.FONTS.includes(pack.brand.fonts.body));
}

t('pack ids are unique', new Set(packs.SHOW_PACKS.map((p) => p.id)).size === packs.SHOW_PACKS.length);
t('4 to 6 packs, at least 2 not for gaming (owner, 2026-12-03)', packs.SHOW_PACKS.length >= 4 && packs.SHOW_PACKS.length <= 6 && packs.SHOW_PACKS.filter((p) => p.category === 'talk').length >= 2);
t('every art set has a pack that uses it', art.PACK_ARTS.every((n) => packs.SHOW_PACKS.some((p) => p.stinger.art.startsWith(n + '.'))));
t('every pack style survives the server', art.WIDGET_STYLES.filter((s) => s !== 'plain').every((g) => brandSchema.sanitizeBrand({ graphics: g }).graphics === g) && brandSchema.sanitizeBrand({ graphics: 'evil' }).graphics === undefined);
t('unknown art and stinger ids are dropped by the server', (() => {
  const s = schema.sanitizeScenes([{ id: 'a', name: 'A', layers: [{ id: 'w', type: 'widget', props: { kind: 'art', art: 'evil.script' } }], transition: { type: 'stinger', ms: 900, cutAt: 400, art: '<script>' } }]);
  return s[0].layers[0].props.art === art.ART_IDS[0] && s[0].transition.art === undefined;
})());
t('a plain lower third keeps no style field', (() => {
  const s = schema.sanitizeScenes([{ id: 'a', name: 'A', layers: [{ id: 'w', type: 'widget', props: { kind: 'lowerThird' } }] }]);
  return s[0].layers[0].props.style === undefined;
})());

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall pack checks passed');
