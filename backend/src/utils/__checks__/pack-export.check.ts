/**
 * `.cuepack` export and code-free look packs (docs/THEME_PACKS.md 10.4).
 *
 *   run: npx tsx src/utils/__checks__/pack-export.check.ts   (pure, nothing running)
 *
 * Asserts: an exported pack reads back through the import's own zip reader and
 * manifest reader as the same manifest, with its files byte for byte; a theme
 * folder converted on import exports as Cue's own format; an imported pack.json
 * or theme.json is replaced; the export never carries a version key or ids; the
 * download name is the id and version only. Look packs: only pack.json, a known
 * base, palette/colours/fonts/words cleaned to the base, a look pack with any
 * other file refused, a code pack cannot claim the look contract; the expired-
 * import sweep picks only old files no version lists.
 */
import { readPackZip } from '../packZip';
import { readManifest } from '../packManifest';
import { exportName, exportPackZip, packJsonOf } from '../packExport';
import { readLookChoice } from '../packLookFile';
import { orphanKeys, GRACE_MS } from '../packSweepRules';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};
const b = (s: string) => Buffer.from(s, 'utf8');

function roundTrip(input: Array<{ path: string; data: Buffer }>) {
  const first = readManifest(input);
  if (!first.ok) throw new Error(first.message);
  const files = [...first.files].map(([path, data]) => ({ path, data }));
  const zip = exportPackZip(first.manifest, files);
  const back = readPackZip(zip);
  if (!back.ok) throw new Error(back.message);
  const again = readManifest(back.files);
  if (!again.ok) throw new Error(again.message);
  return { first, again, zip, back };
}

// 1. A Cue .cuepack with code, css, a stinger and presets.
const cue = roundTrip([
  { path: 'pack.json', data: b(JSON.stringify({ format: 1, id: 'my-pack', name: 'My pack', version: '1.2.3', legal: 'Mine.', brand: { accent: '#FF0000', tokens: { ink: '#000000' } }, palettes: ['day'], presets: { moments: ['Wow'], lowerThirds: [{ title: 'Hi', subtitle: 'There' }], ticker: ['Line'] }, css: ['css/a.css'], slots: { brb: { entry: 'scenes/brb.js' }, live: 'scenes/live.js' }, stinger: { file: 'exports/st.webm', cutAt: 400, ms: 900 }, fallback: { still: 'plates/a.png' } })) },
  { path: 'scenes/brb.js', data: b('export function mount() { return {}; }') },
  { path: 'scenes/live.js', data: b('export function mount() { return {}; }') },
  { path: 'css/a.css', data: b('.a{color:red}') },
  { path: 'exports/st.webm', data: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]) },
  { path: 'plates/a.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
]);
t('a .cuepack export reads back as the same manifest', JSON.stringify(cue.again.manifest) === JSON.stringify(cue.first.manifest));
t('every file but pack.json comes back byte for byte', [...cue.first.files].filter(([p]) => p !== 'pack.json').every(([p, d]) => cue.again.files.get(p)?.equals(d)));
t('one pack.json, written from the manifest', cue.back.files.filter((f) => f.path === 'pack.json').length === 1);

// 2. A theme folder converted on import exports as a .cuepack.
const theme = roundTrip([
  { path: 'theme.json', data: b(JSON.stringify({ id: 'their-theme', name: 'Their theme', version: '1.1.0', accent: '#00FF00', moments: ['Go'] })) },
  { path: 'scenes/journey.js', data: b("import x from '/themes/their-theme/js/x.js'; export function mount() { return {}; }") },
  { path: 'js/x.js', data: b('export default 1;') },
]);
t('a converted theme folder exports as pack.json, no theme.json', theme.back.files.some((f) => f.path === 'pack.json') && !theme.back.files.some((f) => f.path === 'theme.json'));
t('and keeps its contract, slots and words', theme.again.manifest.contract === 'kazenomichi-1.1' && theme.again.manifest.slots.startingSoon?.entry === 'scenes/journey.js' && theme.again.manifest.moments[0] === 'Go');

// 3. Nothing that is not the pack's own.
const json = JSON.stringify(packJsonOf(cue.first.manifest));
t('pack.json has no key, workspace, user or pack-origin address', !/"key"|workspace|userId|frameBase|\/p\/[0-9a-f]{32}/i.test(json));
t('the download name is the id and version only', exportName({ id: 'my-pack', version: '1.2.3' }) === 'my-pack-1.2.3.cuepack' && exportName({ id: '../x"y', version: '1.0.0;rm' }) === 'xy-1.0.0.cuepack');

// 4. Code-free look packs.
const lookJson = { format: 1, kind: 'look', id: 'my-look', name: 'My look', version: '1.0.0', look: { base: 'neon-vice', palette: 'ultraviolet', colors: { accent: '#112233', text: 'red', evil: '#000000' }, fonts: { heading: 'Oswald', body: 'Comic Sans' }, fields: { channel: '@me<script>', nope: 'x' } } };
const look = readManifest([{ path: 'pack.json', data: b(JSON.stringify(lookJson)) }]);
t('a look pack reads with no slots and the look contract', look.ok && look.manifest.contract === 'cue-look-1' && Object.keys(look.manifest.slots).length === 0 && look.manifest.look?.base === 'neon-vice');
const lk = look.ok ? look.manifest.look : undefined;
t('only hex colours of known tokens are kept', JSON.stringify(lk?.colors) === JSON.stringify({ accent: '#112233' }));
t('only fonts on Cue\'s list are kept', lk?.fonts.heading === 'Oswald' && lk?.fonts.body === undefined);
t('only the base pack\'s words are kept, cleaned', lk?.fields.channel === '@me script' && !('nope' in (lk?.fields ?? {})), JSON.stringify(lk?.fields));
t('the palette must be the base pack\'s', lk?.palette === 'ultraviolet' && (readLookChoice({ base: 'neon-vice', palette: 'zzz' }) as { palette: string }).palette === '');
const sneaky = readManifest([{ path: 'pack.json', data: b(JSON.stringify(lookJson)) }, { path: 'evil.js', data: b('alert(1)') }]);
t('a look pack with any other file is refused', !sneaky.ok && /only pack\.json/.test(sneaky.message));
const unknown = readManifest([{ path: 'pack.json', data: b(JSON.stringify({ ...lookJson, look: { base: 'not-a-pack' } })) }]);
t('a look pack on an unknown base is refused', !unknown.ok);
const claim = readManifest([{ path: 'pack.json', data: b(JSON.stringify({ format: 1, id: 'c', name: 'C', version: '1.0.0', contract: 'cue-look-1', slots: { brb: 'a.js' } })) }, { path: 'a.js', data: b('x') }]);
t('a code pack cannot claim the look contract', claim.ok && claim.manifest.contract === 'cue-widget-1');
if (look.ok) {
  const out = readPackZip(exportPackZip(look.manifest, []));
  const again = out.ok ? readManifest(out.files) : null;
  t('a look pack exports and imports again as the same look', Boolean(again?.ok && JSON.stringify(again.manifest) === JSON.stringify(look.manifest)) && out.ok && out.files.length === 1);
}

// 5. The expired-import sweep's file choice.
const ws = 'a'.repeat(24), other = 'b'.repeat(24), sha = (c: string) => c.repeat(64);
const now = Date.now(), old = new Date(now - GRACE_MS - 1000), fresh = new Date(now - 1000);
const used = new Map([[ws, new Set([sha('1')])]]);
const picked = orphanKeys([
  { key: `packs/${ws}/${sha('1')}`, at: old }, { key: `packs/${ws}/${sha('2')}`, at: old }, { key: `packs/${ws}/${sha('3')}`, at: fresh },
  { key: `packs/${other}/${sha('1')}`, at: old }, { key: 'packs/readme.txt', at: old }, { key: `uploads/${ws}/${sha('2')}`, at: old },
], used, now);
t('the sweep picks old files no version of their workspace lists', JSON.stringify(picked) === JSON.stringify([`packs/${ws}/${sha('2')}`, `packs/${other}/${sha('1')}`]), JSON.stringify(picked));

process.stdout.write(failed ? `\n${failed} pack-export check(s) failed\n` : '\nall pack-export checks passed\n');
process.exit(failed ? 1 : 0);
