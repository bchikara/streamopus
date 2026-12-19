// Run: node lib/packs/__checks__/bridge.check.mjs  (bundles the modules with esbuild first)
// The bridge between Cue and an imported pack's sandboxed frame (lib/packs/bridge.ts, docs/THEME_PACKS.md 5.2):
// forged messages are refused (wrong window, a real origin instead of the opaque "null", extra fields, unknown
// kinds, bad ids, out-of-range numbers); text to the pack is cleaned (no control or direction characters, no
// angle brackets, capped); the state carries no ids, tokens or addresses; events go once; Cue's own fired
// graphics are not drawn twice under a pack that draws them; pack file addresses never leave the pack's path.
// Also: imported pack scenes survive the server's scene rules, a key from outside the pattern is dropped,
// and the folder zip writer's CRC matches a known value.
import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'node_modules', '.cue-check');
const bundle = (src, name) => { const out = path.join(dir, name); execSync(`npx --no-install esbuild "${src}" --bundle --platform=node --format=esm --outfile="${out}" --log-level=error`, { cwd: root }); return out; };
const bridge = await import(bundle('lib/packs/bridge.ts', 'pack-bridge.mjs'));
const zip = await import(bundle('lib/packs/zip.ts', 'pack-zip.mjs'));
const imported = await import(bundle('lib/packs/imported.ts', 'pack-imported.mjs'));
const schema = await import(bundle('../backend/src/utils/sceneSchema.ts', 'scene-schema-theme.mjs'));
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const read = bridge.readHostMessage;

// Forged messages
t('a real message from the host is read', read({ cue: 1, t: 'done', id: 'a-42' }, 'null', true)?.t === 'done');
t('the same message from another window is refused', read({ cue: 1, t: 'ready' }, 'null', false) === null);
t('a message with a real origin is refused (not the sandboxed host)', read({ cue: 1, t: 'ready' }, 'https://evil.example', true) === null);
t('a message from the app origin is refused', read({ cue: 1, t: 'ready' }, 'http://localhost:3000', true) === null);
t('extra fields are refused', read({ cue: 1, t: 'ready', token: 'x', more: 1 }, 'null', true) === null);
t('unknown kinds are refused', read({ cue: 1, t: 'navigate', url: 'https://evil.example' }, 'null', true) === null);
t('a missing marker is refused', read({ t: 'ready' }, 'null', true) === null);
t('bad ids are refused', read({ cue: 1, t: 'done', id: '../x' }, 'null', true) === null && read({ cue: 1, t: 'done', id: 'x'.repeat(65) }, 'null', true) === null);
t('numbers out of range are refused', read({ cue: 1, t: 'perf', busy: -1 }, 'null', true) === null && read({ cue: 1, t: 'beat', lag: Infinity }, 'null', true) === null);
t('arrays and strings are refused', read([1], 'null', true) === null && read('{"cue":1,"t":"ready"}', 'null', true) === null);
t('a fail reason outside the list is refused', read({ cue: 1, t: 'fail', why: 'other' }, 'null', true) === null);
t('error text is cleaned', read({ cue: 1, t: 'error', message: '<img src=x onerror=1>‮' }, 'null', true)?.message === 'img src=x onerror=1');

// Text and state
t('control and direction characters and brackets go', bridge.cleanText('a\u0000b‮c<script>', 40) === 'a b c script');
t('text is capped', bridge.cleanText('x'.repeat(500), 40).length === 40);
const show = { rev: 1, clean: true, countdown: { phase: 'running', durationMs: 300000, endsAt: 10_000, remainingMs: 0 }, goal: { on: true, label: 'Subs <b>', current: 3, target: 10 }, ticker: { on: true, text: 'hi' }, lowerThird: { id: 'lt1', title: 'Ada', subtitle: 'Host', seconds: 6, until: null, on: true }, lastMoment: '' };
const alert = { id: 'al1', event: { kind: 'tip', name: '<Eve>', amount: 5, currency: 'USD', message: 'hey\u0007', source: 'kofi' }, at: 0, until: 9e15, speech: null };
const feed = bridge.packFeed(show, 1000, { id: 'm1', text: 'CLUTCH', until: 9e15 }, alert, 0);
t('countdown end is moved to the local clock', feed.countdown.endsAt === 9000);
t('alert text is cleaned before it reaches the pack', feed.alert.name === 'Eve' && feed.alert.message === 'hey' && feed.alert.amount === '5 USD');
const state = bridge.bridgeState(feed, { name: 'Show', handles: { youtube: 'cuehq' } }, 'the-yard');
const stateJson = JSON.stringify(state);
t('state has the handle and palette', state.handle === '@cuehq' && state.palette === 'the-yard' && state.clean === true);
t('state carries no ids, tokens or addresses', !/token|session|userId|https?:|@pack|sessionId/i.test(stateJson), stateJson);
t('a palette outside the pattern is dropped', bridge.bridgeState(feed, undefined, '"><x').palette === '');
const sent = new Set();
const first = bridge.newEvents(feed, sent);
first.forEach((e) => sent.add(e.id));
t('alert, moment and lower third go once each', first.length === 3 && bridge.newEvents(feed, sent).length === 0);

// Scenes
const L = (id, type, props, extra = {}) => ({ id, type, name: id, x: 0, y: 0, w: 100, h: 100, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props, ...extra });
const scene = { id: 's', name: 'Live', layers: [L('pack-live', 'theme', { key: 'a'.repeat(32), slot: 'live', overlay: true }), L('show-lt-lt1', 'widget', { kind: 'lowerThird' }), L('show-ticker', 'widget', { kind: 'ticker' })] };
const fed = bridge.applyPackFeed(scene, feed);
t('the pack gets the feed in its theme layer', typeof fed.layers[0].props.feed === 'string' && JSON.parse(fed.layers[0].props.feed).moment.text === 'CLUTCH');
t('Cue does not draw a lower third the pack draws', !fed.layers.some((l) => l.id === 'show-lt-lt1') && fed.layers.some((l) => l.id === 'show-ticker'));
t('scenes without a pack are untouched', bridge.applyPackFeed({ id: 'x', name: 'x', layers: [L('a', 'text', {})] }, feed).layers.length === 1);

// Addresses
const key = 'b'.repeat(32);
t('pack files load from the pack path', bridge.packFileUrl(`@pack/${key}/exports/stinger.webm`) === `${bridge.PACK_ORIGIN}/p/${key}/exports/stinger.webm`);
t('a path with .. is refused', bridge.packFileUrl(`@pack/${key}/../x`) === '');
t('a non-key is refused', bridge.packFileUrl('@pack/notakey/x.webm') === '');
t('the host frame address is per key and slot', bridge.packHostUrl(key, 'brb') === `${bridge.PACK_ORIGIN}/h/${key}/brb`);

// Imported scenes through the server's rules
const version = { id: 'v', seq: 1, version: '1.0.0', key, status: 'active', createdAt: '', frameBase: '', scan: {}, manifest: {
  id: 'a', name: 'A', version: '1.0.0', legal: '', contract: 'kazenomichi-1.1', accent: '#E8A23A', tokens: { ink: '#15110D' }, palettes: ['p1'], copy: {}, webcam: { x: 1412, y: 728, width: 428, height: 240 },
  moments: [], lowerThirds: [], ticker: [], slots: { startingSoon: { entry: 's.js', overlay: false }, live: { entry: 'g.js', overlay: true } }, stinger: { file: 'exports/stinger.webm', cutAt: 560, ms: 1200 }, fallback: { loop: 'exports/stinger.webm' },
} };
const scenes = imported.importedScenes(version, 'p1');
const clean = schema.sanitizeScenes(scenes);
t('imported scenes survive the server\'s rules', Array.isArray(clean) && clean.length === 2);
const live = Array.isArray(clean) ? clean[1] : null;
const theme = live?.layers.find((l) => l.type === 'theme');
t('the theme layer keeps key, slot and overlay', theme?.props.key === key && theme.props.slot === 'live' && theme.props.overlay === true, JSON.stringify(theme?.props));
t('the host camera sits in the pack\'s webcam slot', Math.abs((live?.layers.find((l) => l.type === 'person')?.x ?? 0) - 73.54) < 0.1);
t('the stinger is the pack\'s WebM', live?.transition.type === 'stinger' && live.transition.src === `@pack/${key}/exports/stinger.webm` && live.transition.cutAt === 560);
const forged = schema.sanitizeScenes([{ id: 'x', name: 'x', layers: [L('t', 'theme', { key: 'ZZ', slot: 'nope', still: '../../x' })], transition: { type: 'stinger', src: '@pack/zz/../x' } }]);
t('a bad key, slot, path and stinger are cleaned', forged[0].layers[0].props.key === '' && forged[0].layers[0].props.slot === 'startingSoon' && forged[0].layers[0].props.still === '' && forged[0].transition.src === '');

// Zip
t('CRC32 of "123456789" is cbf43926', zip.crc32(new TextEncoder().encode('123456789')).toString(16) === 'cbf43926');
const z = zip.storedZip([{ path: 'theme.json', data: new TextEncoder().encode('{}') }]);
t('the folder zip has a central directory', z[z.length - 22] === 0x50 && z[z.length - 21] === 0x4b);

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
