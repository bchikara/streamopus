// Run: node --experimental-strip-types lib/stage/__checks__/people.check.mjs
import { arrangePeople } from '../peopleLayout.ts';
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const inside = (r) => r.x >= -0.001 && r.y >= -0.001 && r.x + r.w <= 100.001 && r.y + r.h <= 100.001;
const overlap = (a, b) => a.x < b.x + b.w - 0.001 && b.x < a.x + a.w - 0.001 && a.y < b.y + b.h - 0.001 && b.y < a.y + a.h - 0.001;
const rows = (rs) => { const ys = [...new Set(rs.map((r) => r.y.toFixed(2)))]; return ys.map((y) => rs.filter((r) => r.y.toFixed(2) === y).length).join('+'); };
const FULL = { w: 1920, h: 1080 };
const expect16x9 = { 1: '1', 2: '2', 3: '3', 4: '2+2', 5: '3+2', 6: '3+3', 7: '4+3', 8: '4+4' };
for (let n = 1; n <= 12; n++) {
  const rs = arrangePeople(n, FULL);
  t(`${n}: inside and no overlap`, rs.length === n && rs.every(inside) && rs.every((a, i) => rs.every((b, j) => i === j || !overlap(a, b))));
  t(`${n}: tiles 4:5 to 16:9`, rs.every((r) => { const a = (r.w * 19.2) / (r.h * 10.8); return a > 0.79 && a < 1.79; }));
  if (expect16x9[n]) t(`${n} in 16:9 sits ${expect16x9[n]}`, rows(rs) === expect16x9[n], rows(rs));
}
const three = arrangePeople(3, FULL), twoOne = 532 / 1080 * 100;
t('3 people: faces about 1.5x bigger than 2+1', three[0].h / twoOne > 1.4, (three[0].h / twoOne).toFixed(2));
const five = arrangePeople(5, FULL);
t('5 people: short row tiles are not narrower', five[4].w >= five[0].w - 0.01);
const tall = arrangePeople(3, { w: 1080, h: 1920 });
t('3 in 9:16 stacks, not a thin row', rows(tall) !== '3', rows(tall));
const sp = arrangePeople(4, FULL, { preset: 'spotlight', featured: 2 });
t('spotlight: featured is biggest', sp[2].w * sp[2].h > Math.max(...sp.filter((_, i) => i !== 2).map((r) => r.w * r.h)) * 3);
t('spotlight: inside and no overlap', sp.every(inside) && sp.every((a, i) => sp.every((b, j) => i === j || !overlap(a, b))));
const row = arrangePeople(4, FULL, { preset: 'row' });
t('row: everyone in one row', rows(row) === '4');
const spk = arrangePeople(3, FULL, { preset: 'speaker', featured: 1 });
t('speaker: only the speaker is shown', spk[1].w === 100 && spk[0].w === 0 && spk[2].w === 0);
const tallSp = arrangePeople(4, { w: 1032, h: 1190 }, { preset: 'spotlight', featured: 0 });
t('9:16 spotlight: featured on top, full width, about 65% tall', tallSp[0].y === 0 && tallSp[0].w > 99 && Math.abs(tallSp[0].h - 65) < 2, JSON.stringify(tallSp[0]));
t('9:16 spotlight: the others share one row below', new Set(tallSp.slice(1).map((r) => r.y.toFixed(2))).size === 1 && tallSp.slice(1).every((r) => r.y > tallSp[0].h));
t('9:16 spotlight: inside and no overlap', tallSp.every(inside) && tallSp.every((a, i) => tallSp.every((b, j) => i === j || !overlap(a, b))));
process.exit(fail ? 1 : 0);
