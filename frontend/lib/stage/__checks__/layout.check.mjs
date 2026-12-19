// Run: node --experimental-strip-types lib/stage/__checks__/layout.check.mjs
import { registerHooks } from 'node:module';
// The app imports without file extensions (bundler resolution); let Node find the .ts files.
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const { autoLayout } = await import('../layout.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const inside = (r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= 100.001 && r.y + r.h <= 100.001;
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
for (const n of [1, 2, 3, 4, 5, 6, 7, 9]) {
  const { people } = autoLayout(n, false);
  t(`${n} people: ${n} tiles`, people.length === n);
  t(`${n} people: all inside canvas`, people.every(inside), JSON.stringify(people.map((r) => r.x.toFixed(1) + ',' + r.y.toFixed(1))));
  t(`${n} people: no overlap`, people.every((a, i) => people.every((b, j) => i === j || !overlap(a, b))));
  t(`${n} people: tiles 4:5 to 16:9`, people.every((r) => { const a = (r.w * 16) / (r.h * 9); return a > 0.79 && a < 1.79; }));
}
const one = autoLayout(1, false).people[0];
t('1 person fills most of the canvas', one.w > 85, one.w.toFixed(1));
for (const n of [0, 1, 3]) {
  const l = autoLayout(n, true);
  t(`screen + ${n}: screen inside`, inside(l.screen));
  t(`screen + ${n}: people beside, not over, the screen`, l.people.every((p) => !overlap(p, l.screen) && inside(p)));
}
process.exit(fail ? 1 : 0);
