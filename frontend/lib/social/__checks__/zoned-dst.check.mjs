// Wall time to instant across DST in the browser's copy (lib/social/zoned.ts wallToUtc), on the
// same table as the backend (backend/src/services/social/__checks__/dst-cases.json): New York,
// London, Sydney (southern), Kolkata (no DST, +05:30), Adelaide (+09:30/+10:30) and Lord Howe
// (a 30-minute jump), both transitions, each side. A skipped time moves forward by the jump; a
// doubled one takes the first; every other time maps exactly; the datetime-local round trip holds.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/social/__checks__/zoned-dst.check.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const Z = await import('../zoned.ts');

const here = path.dirname(fileURLToPath(import.meta.url));
const table = JSON.parse(fs.readFileSync(path.join(here, '../../../../backend/src/services/social/__checks__/dst-cases.json'), 'utf8'));
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (!ok && x ? '  ' + x : '')); };
const wallOf = (s) => { const [d, hm] = s.split(' '); const [year, month, day] = d.split('-').map(Number); const [hour, minute] = hm.split(':').map(Number); return { year, month, day, hour, minute }; };

for (const [tz, wall, want, what] of table.cases) {
  const got = new Date(Z.wallToUtc(wallOf(wall), tz)).toISOString();
  t(`${tz} ${wall} (${what})`, got === want, `got ${got}, want ${want}`);
  // The composer's field: the same wall time typed into "Pick a time" gives the same instant.
  t(`${tz} ${wall} through the datetime-local field`, Z.localInputToUtc(wall.replace(' ', 'T'), tz) === Date.parse(want));
}

for (const [tz, day, jump] of table.days) {
  let off = 0;
  for (let m = 0; m < 1440; m++) {
    const w = { ...wallOf(`${day} 00:00`), hour: Math.floor(m / 60), minute: m % 60 };
    const back = Z.utcToLocalInput(Z.wallToUtc(w, tz), tz);
    if (back !== `${day}T${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`) off++;
  }
  t(`${tz} ${day}: every minute that exists maps to itself (${jump} skipped)`, off === jump, `${off} minutes read otherwise`);
}

if (fail) { console.log(`zoned-dst: ${fail} failed`); process.exit(1); }
console.log('zoned-dst: all passed');
