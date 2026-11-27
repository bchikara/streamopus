// Standalone check that docs/legal/DATA_RETENTION.md has a row for every model with personal data. Pure: reads files only.
//
//   run (from backend/):  npx tsx src/utils/__checks__/data-retention-doc.check.ts
//
// Asserts: every file in src/models/ is either named in the retention schedule
// as `models/<Name>.ts`, or listed below as holding no personal data (with the
// reason). A new model fails this check until someone decides which it is, so
// the schedule and the privacy policy cannot silently fall behind the code.
// Also asserts the schedule and the legal open questions stay marked DRAFT.

import fs from 'fs';
import path from 'path';

let n = 0;
let fail = 0;
const t = (name: string, ok: boolean): void => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const root = path.resolve(__dirname, '../../../..');
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');

/** Models with no personal data: style presets and settings that carry only the owner's id. */
const NO_PERSONAL: Record<string, string> = {
  CaptionStyle: 'caption look preset; owner id only, deleted with the account',
  ClipPreset: 'clip shape preset; owner id only, deleted with the account',
  EditTemplate: 'edit look preset, never content; owner id only, deleted with the account',
};

const schedule = read('docs/legal/DATA_RETENTION.md');
const models = fs.readdirSync(path.join(root, 'backend/src/models'))
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
  .map((f) => f.replace(/\.ts$/, ''));

t('found the models folder', models.length > 20);
for (const m of models) {
  const named = schedule.includes(`models/${m}.ts`);
  const exempt = m in NO_PERSONAL;
  t(`${m}: ${named ? 'has a retention row' : exempt ? `no personal data (${NO_PERSONAL[m]})` : 'MISSING from docs/legal/DATA_RETENTION.md'}`, named || exempt);
}
for (const m of Object.keys(NO_PERSONAL)) t(`exempt model ${m} still exists`, models.includes(m));

t('retention schedule is marked DRAFT', /\*\*DRAFT/.test(schedule));
t('open questions are marked DRAFT', /\*\*DRAFT/.test(read('docs/legal/OPEN_QUESTIONS.md')));

process.stdout.write(`\n${n - fail}/${n} passed\n`);
if (fail) process.exit(1);
