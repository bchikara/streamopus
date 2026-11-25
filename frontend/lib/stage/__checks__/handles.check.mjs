// Run: node --experimental-strip-types lib/stage/__checks__/handles.check.mjs
// Social handles on the brand kit (lib/stage/handles.ts) and the server's copy of the same rules
// (backend/src/utils/socialHandles.ts, compared as text): @ dropped, profile links turned into the handle, websites
// kept as host and path, junk refused.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const front = await import('../handles.ts');
// The backend is CommonJS, so its copy cannot be imported here: it must be the same code, word for word.
const body = (src) => src.slice(src.indexOf('export const SOCIAL_PLATFORMS'), src.indexOf('export interface HandleItem') > 0 ? src.indexOf('export interface HandleItem') : undefined).trim();
const frontSrc = readFileSync(new URL('../handles.ts', import.meta.url), 'utf8');
const backSrc = readFileSync(new URL('../../../../backend/src/utils/socialHandles.ts', import.meta.url), 'utf8');
const { normalizeHandle, normalizeHandles, handleList } = front;
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };

const cases = [
  ['x', '@cuehq', 'cuehq'],
  ['x', 'https://x.com/cuehq', 'cuehq'],
  ['x', 'twitter.com/cuehq?s=20', 'cuehq'],
  ['instagram', 'https://www.instagram.com/cue.live/', 'cue.live'],
  ['tiktok', 'https://www.tiktok.com/@cue_live', 'cue_live'],
  ['youtube', 'https://www.youtube.com/@CueShow', 'CueShow'],
  ['youtube', 'youtube.com/c/CueShow', 'CueShow'],
  ['youtube', 'https://youtube.com/channel/UC123abc', 'UC123abc'],
  ['twitch', 'twitch.tv/cuelive', 'cuelive'],
  ['twitch', '  @@cuelive  ', 'cuelive'],
  ['linkedin', 'https://www.linkedin.com/in/ada-lovelace/', 'ada-lovelace'],
  ['linkedin', 'linkedin.com/company/cue', 'cue'],
  ['instagram', 'john.doe', 'john.doe'],
  ['x', 'https://instagram.com/notx', ''],
  ['x', 'name with spaces!', 'namewithspaces'],
  ['website', 'https://www.Cue.live/', 'cue.live'],
  ['website', 'cue.live/links', 'cue.live/links'],
  ['website', 'http://example.org/a/b/', 'example.org/a/b'],
  ['website', 'not a site', ''],
  ['website', 'javascript:alert(1)', ''],
  ['x', '', ''],
  ['x', 42, ''],
];
for (const [p, input, want] of cases) {
  const got = normalizeHandle(p, input);
  t(`${p}: ${JSON.stringify(input)} -> ${JSON.stringify(want)}`, got === want, got);
}
t('a long handle is capped', normalizeHandle('x', 'a'.repeat(200)).length === 60);

const all = normalizeHandles({ x: '@a', youtube: '', website: 'https://b.com', evil: 'x', twitch: null });
t('empty and unknown platforms dropped', JSON.stringify(all) === JSON.stringify({ x: 'a', website: 'b.com' }), JSON.stringify(all));
t('the server applies the same rules (same code)', body(frontSrc) === body(backSrc) && body(frontSrc).length > 500);
t('junk input is an empty set', JSON.stringify(normalizeHandles(null)) === '{}' && JSON.stringify(normalizeHandles('x')) === '{}');

const list = handleList({ website: 'cue.live', x: 'cuehq', youtube: '@CueShow', linkedin: 'ada' });
t('list in platform order', list.map((i) => i.platform).join(',') === 'youtube,x,linkedin,website', list.map((i) => i.platform).join(','));
t('social handles get an @, website and LinkedIn do not', list[0].text === '@CueShow' && list[1].text === '@cuehq' && list[2].text === 'ada' && list[3].text === 'cue.live');
t('limited to chosen platforms', handleList({ x: 'a', twitch: 'b' }, ['twitch']).map((i) => i.text).join() === '@b');
t('no handles, empty list', handleList(undefined).length === 0);

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall handles checks passed');
