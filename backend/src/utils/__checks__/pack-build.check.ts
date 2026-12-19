/**
 * The theme builder's rules (docs/THEME_PACKS.md 13): utils/packBuild.ts,
 * packBuildRequest.ts, packBuildImport.ts, and the look rules with a builder
 * pack (packLookRules.ts with a finder).
 *
 *   run: npx tsx src/utils/__checks__/pack-build.check.ts   (pure, nothing running)
 *
 * Asserts: web pages, imported theme screens, scene sources and custom HTML
 * widgets are refused; the request is read as choices only (bad stinger,
 * style, ids, palettes, fields, presets cleaned); a pack id never takes a
 * built-in pack's id; tags the browser sent are replaced by the server's,
 * device ids, account binds and HTML are dropped; field targets must name a
 * real layer and a prop it has; media addresses are gathered and rewritten;
 * the look rules accept a server-built update of a builder pack and refuse a
 * browser layer that claims to be the pack's; an export carries no version
 * key and imports again as the same scenes; an import refuses a file that is
 * not its own, a link, a web layer and any file that is not media.
 */
import { randomUUID } from 'crypto';
import { sanitizeScenes, type Layer, type Scene } from '../sceneSchema';
import { assembleBuild, buildFields, buildManifest, buildSceneProblem, mediaOf, restyleManifest, rewriteMedia, type BuildInput, type BuildSlot } from '../packBuild';
import { BUILTIN_IDS, readBuildAsk, slugFor } from '../packBuildRequest';
import { readBuildImport } from '../packBuildImport';
import { lookChangeProblem, readIntent, type FindPack } from '../packLookRules';
import { packManifest, restyleScenes } from '../packRestyle';
import { sanitizeBrand } from '../brandSchema';
import { packJsonOf } from '../packExport';
import { readManifest } from '../packManifest';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const KEY = 'a'.repeat(32);
const layer = (type: Layer['type'], name: string, props: Record<string, string | number | boolean> = {}, extra: Partial<Layer> = {}): Layer => ({
  id: randomUUID().slice(0, 12), type, name, x: 0, y: 0, w: 50, h: 50, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false,
  flipH: false, flipV: false, volume: 1, muted: false, filters: [], props, ...extra,
});
const scene = (name: string, layers: Layer[]): Scene => ({ id: randomUUID().slice(0, 12), name, layers });
const SLOTS: BuildSlot[] = ['startingSoon', 'live', 'brb', 'ending', 'offline'];

function fiveScenes(): Record<BuildSlot, Scene> {
  const s = (n: string, extra: Layer[] = []) => scene(n, [layer('color', 'Backdrop', { color: '@background' }), layer('text', 'Title', { text: n, size: 3 }), ...extra]);
  return {
    startingSoon: s('Starting soon', [layer('image', 'Art', { src: `@pack/${KEY}/assets/sky.png`, fit: 'cover' })]),
    live: scene('Live', [layer('display', 'Game'), layer('camera', 'Cam', { device: 'FaceTime HD', deviceId: 'abc123' }), layer('person', 'Guest', { bind: `user:${'f'.repeat(24)}` })]),
    brb: s('Be right back', [layer('widget', 'Ticker', { kind: 'ticker', text: 'Back soon', html: '<b>x</b>' })]),
    ending: s('Ending'), offline: s('Offline'),
  };
}
const input = (over: Partial<BuildInput> = {}): BuildInput => ({
  slug: 'my-night', version: '1.0.0', key: KEY, bySlot: fiveScenes(), stinger: { art: 'inkSteel.panels', ms: 1100, cutAt: 550 },
  base: 'neon-vice', category: 'gaming', mood: 'Night drives', brand: sanitizeBrand({ name: 'Night', pack: 'my-night', graphics: 'comic' }),
  palettes: [{ id: 'main', name: 'Main', colors: {} }], fields: [{ key: 'title', label: 'Starting line', targets: [{ slot: 'startingSoon', layer: 'Title', prop: 'text' }, { slot: 'brb', layer: 'Nope', prop: 'text' }, { slot: 'live', layer: 'Game', prop: 'text' }] }],
  presets: { lowerThirds: [], moments: ['Wow'], ticker: [] }, ...over,
});

// 1. Layers a pack may not carry.
for (const [type, props] of [['web', { url: 'https://evil.example' }], ['theme', { key: KEY }], ['scene', { sceneId: 'x' }]] as const) {
  t(`a ${type} layer is refused`, Boolean(buildSceneProblem(scene('S', [layer(type, 'L', props)]))));
}
t('a custom HTML widget is refused', Boolean(buildSceneProblem(scene('S', [layer('widget', 'W', { kind: 'custom', html: '<script>x</script>' })]))));
t('Cue layers and widgets pass', buildSceneProblem(fiveScenes().brb) === null && buildSceneProblem(fiveScenes().live) === null);

// 2. The request is choices only.
const ask = readBuildAsk({ name: ' <b>Night</b>\u0007 Run ', stinger: { art: 'inkSteel.panels' }, style: 'nope', packId: 'x', slots: { live: 'ok-id', brb: '../x' }, palettes: [{ name: 'Main', colors: {} }, { name: 'Ice', colors: { accent: '#00FFFF', text: 'red' } }], fields: [{ key: 'bad key', label: 'x', targets: [{ slot: 'live', layer: 'L', prop: 'text' }] }], presets: { moments: ['a'.repeat(99)], ticker: [7] } });
t('the request is cleaned', typeof ask !== 'string' && !/[<>\u0007]/.test(ask.name) && ask.style === 'plain' && ask.packId === null && ask.slots.live === 'ok-id' && !ask.slots.brb && ask.palettes.length === 1 && ask.fields.length === 0 && ask.presets.moments[0].length === 40 && ask.presets.ticker.length === 0, JSON.stringify(ask));
t('an unknown stinger is refused', typeof readBuildAsk({ name: 'X', stinger: { art: 'evil.js' } }) === 'string');
t('a name is needed', typeof readBuildAsk({ stinger: { art: 'inkSteel.panels' } }) === 'string');
const video = readBuildAsk({ name: 'X', stinger: { src: '/api/setups/assets/x.webm', ms: 99999, cutAt: -5 } });
t('a video stinger keeps its address and clamps its timing', typeof video !== 'string' && 'src' in video.stinger && video.stinger.ms === 5000 && video.stinger.cutAt === 0);
t('a pack id never takes a built-in pack id', [...BUILTIN_IDS].every((id) => slugFor(id.replace(/^my-/, ''), new Set()) !== id) && slugFor('night', new Set(['my-night'])) === 'my-night-2');

// 3. Assembly: tags, private parts, fields, transition.
const forged = fiveScenes();
forged.live.layers[0].pack = { key: 'Anything' };
forged.live.pack = { id: 'neon-vice', slot: 'brb', version: '9.9.9' };
const built = assembleBuild(input({ bySlot: forged }));
if (typeof built === 'string') { t('assembles', false, built); } else {
  const live = built.scenes[1];
  t('scenes are tagged by the server, in slot order', built.scenes.map((s) => `${s.pack?.id}:${s.pack?.slot}:${s.pack?.version}:${s.hotkey}`).join(',') === SLOTS.map((s, i) => `my-night:${s}:1.0.0:${i + 1}`).join(','));
  t('layer keys come from names, not the browser', live.layers.every((l) => l.pack?.key === l.name));
  t('device names and ids are dropped', live.layers[1].props.deviceId === '' && live.layers[1].props.device === '');
  t('a bound account becomes the host', live.layers[2].props.bind === 'host');
  t('widget HTML is dropped', built.scenes[2].layers[2].props.html === '');
  t('every slot plays the drawn stinger', built.scenes.every((s) => s.transition?.type === 'stinger' && s.transition.art === 'inkSteel.panels' && s.transition.src === ''));
  t('fields keep only real targets and read their words', built.fields.length === 1 && built.fields[0].targets.length === 1 && built.fields[0].value === 'Starting soon', JSON.stringify(built.fields));
  const vid = assembleBuild(input({ stinger: { file: 'assets/st.webm', ms: 1200, cutAt: 500 } }));
  t('a video stinger points at the pack file', typeof vid !== 'string' && vid.scenes[0].transition?.src === `@pack/${KEY}/assets/st.webm` && !vid.scenes[0].transition?.art);
  t('a refused layer refuses the pack', typeof assembleBuild(input({ bySlot: { ...fiveScenes(), ending: scene('Ending', [layer('web', 'Page', { url: 'https://x.example' })]) } })) === 'string');
  t('fields need a prop the layer has', buildFields([{ key: 'k', label: 'K', targets: [{ slot: 'startingSoon', layer: 'Backdrop', prop: 'text' }] }], built.scenes).length === 0);
  checkLook(built);
  checkExport(built);
}

// 4. Media addresses.
const media = [scene('A', [layer('image', 'I', { src: '/api/setups/assets/1.png' }), layer('slideshow', 'S', { srcs: '/api/setups/assets/2.png|@logo|https://x.example/3.png' }), layer('alerts', 'Al', { followSound: '/api/setups/assets/s-4.mp3' })])];
t('every media address is found once', mediaOf(media, ['/api/setups/assets/1.png']).sort().join(',') === ['/api/setups/assets/1.png', '/api/setups/assets/2.png', '/api/setups/assets/s-4.mp3', 'https://x.example/3.png'].sort().join(','));
const moved = rewriteMedia(media, new Map([['/api/setups/assets/2.png', `@pack/${KEY}/assets/2.png`]]));
t('rewriting keeps @logo and drops what is not mapped', moved[0].layers[1].props.srcs === `@pack/${KEY}/assets/2.png|@logo` && moved[0].layers[0].props.src === '');

function checkLook(built: Exclude<ReturnType<typeof assembleBuild>, string>): void {
  const v1 = buildManifest({ slug: 'my-night', name: 'Night', version: '1.0.0', build: built });
  const second = assembleBuild(input({ version: '1.1.0', key: 'b'.repeat(32) }));
  if (typeof second === 'string') { t('second version', false, second); return; }
  const v2 = buildManifest({ slug: 'my-night', name: 'Night', version: '1.1.0', build: second });
  const m1 = restyleManifest(v1)!, m2 = restyleManifest(v2)!;
  const find: FindPack = (id, version) => packManifest(id) ?? (id === 'my-night' ? (version === '1.0.0' ? m1 : m2) : undefined);
  const own = layer('text', 'My own note', { text: 'mine' });
  const setup = sanitizeScenes([...m1.scenes.map((s, i) => (i === 0 ? { ...s, layers: [...s.layers, own] } : s))]) as Scene[];
  const intent = readIntent({ mode: 'update', packId: 'my-night', version: '1.1.0' }, find);
  t('the builder pack is found for its workspace only', typeof intent !== 'string' && typeof readIntent({ mode: 'update', packId: 'my-night' }) === 'string');
  if (typeof intent === 'string') return;
  const upd = sanitizeScenes(restyleScenes(setup, intent.pack, {}, 'update').scenes) as Scene[];
  t('an update to 1.1.0 passes the look rules and keeps the creator layer', lookChangeProblem(setup, upd, find) === null && upd.every((s) => s.pack?.version === '1.1.0') && upd[0].layers.some((l) => l.name === 'My own note'), String(lookChangeProblem(setup, upd, find)));
  const evil = upd.map((s, i) => (i === 1 ? { ...s, layers: [...s.layers, layer('web', 'Title#9', { url: 'https://evil.example' }, { pack: { key: 'Title#9' } })] } : s));
  t('a browser layer that claims to be the pack\'s is refused', lookChangeProblem(setup, sanitizeScenes(evil) as Scene[], find) !== null);
  const tune = lookChangeProblem(setup, setup, find);
  t('a setup still on 1.0.0 passes as it is (tune)', tune === null, String(tune));
}

function checkExport(built: Exclude<ReturnType<typeof assembleBuild>, string>): void {
  const m = buildManifest({ slug: 'my-night', name: 'Night', version: '1.0.0', build: built });
  const json = JSON.stringify(packJsonOf(m));
  t('the export carries no version key', !json.includes(KEY) && json.includes('@self/assets/sky.png'));
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const read = readManifest([{ path: 'pack.json', data: Buffer.from(json) }, { path: 'assets/sky.png', data: png }]);
  t('a builder pack reads back', read.ok && read.manifest.contract === 'cue-build-1' && !read.files.has('pack.json'));
  if (!read.ok) return;
  const key2 = 'c'.repeat(32);
  const again = readBuildImport(read.buildRaw, read.manifest, [{ path: 'assets/sky.png', kind: 'image' }], key2);
  t('it imports as the same scenes under the new key', typeof again !== 'string' && JSON.stringify(again.scenes).split(key2).join(KEY) === JSON.stringify(built.scenes), typeof again === 'string' ? again : '');
  t('a picture that is not one of its files is refused', typeof readBuildImport(read.buildRaw, read.manifest, [], key2) === 'string');
  t('a picture that is a code file is refused', typeof readBuildImport(read.buildRaw, read.manifest, [{ path: 'assets/sky.png', kind: 'code' }], key2) === 'string');
  const raw = JSON.parse(json) as { build: { scenes: Scene[] } };
  raw.build.scenes[2].layers.push(layer('web', 'Page', { url: 'https://evil.example' }));
  t('a web layer refuses the import', typeof readBuildImport(raw.build, read.manifest, [{ path: 'assets/sky.png', kind: 'image' }], key2) === 'string');
  const linked = JSON.parse(json) as { build: { scenes: Scene[] } };
  linked.build.scenes[0].layers.push(layer('image', 'Linked', { src: 'https://evil.example/x.png' }));
  t('a linked picture refuses the import', typeof readBuildImport(linked.build, read.manifest, [{ path: 'assets/sky.png', kind: 'image' }], key2) === 'string');
  const other = JSON.parse(json.replace('@self/assets/sky.png', `@pack/${'d'.repeat(32)}/assets/sky.png`)) as { build: unknown };
  const o = readBuildImport(other.build, read.manifest, [{ path: 'assets/sky.png', kind: 'image' }], key2);
  t('another pack\'s file is never kept', typeof o === 'string' || !JSON.stringify(o.scenes).includes('d'.repeat(32)));
  const code = readManifest([{ path: 'pack.json', data: Buffer.from(json) }, { path: 'scenes/x.js', data: Buffer.from('fetch(1)') }]);
  t('a builder pack with a code file is refused', !code.ok);
  const claim = readManifest([{ path: 'pack.json', data: Buffer.from(JSON.stringify({ format: 1, id: 'evil', name: 'E', version: '1.0.0', contract: 'cue-build-1', slots: { brb: 'scenes/brb.js' } })) }, { path: 'scenes/brb.js', data: Buffer.from('x') }]);
  t('a code pack cannot claim the builder contract', claim.ok && claim.manifest.contract === 'cue-widget-1');
}

process.stdout.write(failed ? `\n${failed} pack-build check(s) failed\n` : '\nall pack-build checks passed\n');
process.exit(failed ? 1 : 0);
