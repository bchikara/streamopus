// Run: node scripts/packs/__checks__/packs-export.check.mjs
// The API builds every show pack restyle from backend/src/utils/showPacks.generated.json
// (scripts/packs/export-packs.mjs). This fails when that file no longer matches frontend/lib/packs,
// so a pack added or changed in the browser can never be missing or stale on the server.
import fs from 'node:fs';
import { OUT_FILE, generated } from '../export-packs.mjs';

const want = await generated();
const have = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8') : '';
if (want !== have) {
  console.log('FAIL backend/src/utils/showPacks.generated.json is out of date: run node scripts/packs/export-packs.mjs --write');
  process.exit(1);
}
const n = JSON.parse(have).packs.length;
console.log(`ok   ${n} pack${n === 1 ? '' : 's'} on the server match frontend/lib/packs`);
