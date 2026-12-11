// Run: node --experimental-strip-types lib/keys/__checks__/shortcuts.check.mjs
// Custom shortcuts (edit-custom-shortcuts): the studio's keys use the editor keymap's rules (rebind,
// conflict, steal, reset, reserved browser keys) through the action-list argument; every default
// key of both sets is one the server accepts (backend utils/shortcutPrefs.ts: same combo form,
// RESERVED twin); and the server's RESERVED list is the same as the frontend's.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const K = await import('../../edit/keymap.ts');
const S = await import('../../studio/studioKeymap.ts');
const here = path.dirname(fileURLToPath(import.meta.url));
const serverFile = path.resolve(here, '../../../../backend/src/utils/shortcutPrefs.ts');
let fail = 0;
let n = 0;
const t = (name, ok, extra = '') => { n++; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const A = S.STUDIO_ACTIONS;
const base = K.parsePrefs(null, A);
const b0 = K.bindingsOf(base, A);
t('studio defaults: M, V, H, K, Shift+K, ?', ['m', 'v', 'h', 'k', 'shift+k', '?'].every((k, i) => b0.get(A[i].id)?.[0] === k));
t('a free key binds', K.checkBind(b0, 'studio.mic', 'shift+m', true, A).ok === true);
const taken = K.checkBind(b0, 'studio.mic', 'v', true, A);
t('a taken key names the studio action', !taken.ok && taken.reason === 'taken' && /camera/.test(taken.message), JSON.stringify(taken));
t('a browser key is refused', K.checkBind(b0, 'studio.mic', 'mod+w', true, A).ok === false);
const stolen = K.withKeys(base, 'studio.mic', ['v'], true, A);
const b1 = K.bindingsOf(stolen, A);
t('steal moves the key', b1.get('studio.mic')?.[0] === 'v' && (b1.get('studio.camera') ?? []).length === 0, JSON.stringify(stolen));
t('lookup sends V to the mic now', K.lookupOf(b1).get('v') === 'studio.mic');
t('reset one action', K.bindingsOf(K.resetAction(stolen, 'studio.camera'), A).get('studio.camera')?.[0] === 'v');
t('parse keeps studio ids only for studio', Object.keys(K.parsePrefs({ changed: { 'studio.mic': ['x'], 'edit.split': ['y'] } }, A).changed).join() === 'studio.mic');
t('a change equal to the default is dropped', Object.keys(K.withKeys(base, 'studio.mic', ['m'], false, A).changed).length === 0);

const text = fs.readFileSync(serverFile, 'utf8');
const serverReserved = new Set([...(/RESERVED = new Set\(\[([^\]]+)\]/.exec(text)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]));
t('server RESERVED is the twin of the keymap', serverReserved.size === K.RESERVED.size && [...K.RESERVED].every((k) => serverReserved.has(k)));
const combo = new RegExp(/const COMBO = \/(.+)\/;/.exec(text)?.[1] ?? '^$');
const every = [...K.ACTIONS, ...A].flatMap((a) => [...a.keys.cue, ...a.keys.premiere]);
const refused = every.filter((k) => !combo.test(k) || serverReserved.has(k));
t('every default key is one the server accepts', refused.length === 0, refused.join(' '));
t('a recorded combo is one the server accepts', ['mod+shift+z', 'alt+1', 'shift+arrowleft', ' ', '?', '+', '\\', "'"].every((k) => combo.test(k)));

console.log(`\n${n - fail} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
