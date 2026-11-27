// Standalone check: every Mongoose model's collection has a backup decision (services/backupPolicy.ts).
// Loads every file in src/models (defining models needs no database) and compares.
//
//   run (from backend/):  npx tsx src/services/__checks__/backup-collections.check.ts
//
// Asserts: no model collection is missing from both lists; no name is listed twice; no listed name
// is unused by every model (a renamed or removed model); the left-out ones are only caches or
// short-lived state; mongodump gets one --excludeCollection per left-out name and a --db.

import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { KEPT_COLLECTIONS, LEFT_OUT_COLLECTIONS, compareCounts, countSlack, keptCollections, leftOutCollections, policyProblems } from '../backupPolicy';
import { dumpArgs } from '../backup';

let n = 0;
let fail = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

async function main(): Promise<void> {
  const dir = path.join(__dirname, '../../models');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) await import(path.join(dir, f));
  const models = [...new Set(mongoose.modelNames().map((m) => mongoose.model(m).collection.collectionName))];
  t('models loaded', models.length > 40, models.length);

  const p = policyProblems(models);
  t('every model collection is kept or left out', p.unclassified.length === 0, p.unclassified);
  t('no collection is listed twice', p.duplicated.length === 0, p.duplicated);
  t('no listed collection without a model', p.unknown.length === 0, p.unknown);

  // This week's features are kept explicitly (a regression here loses customer work).
  for (const name of ['workspaces', 'comments', 'sharelinks', 'approvals', 'activities', 'podcasts', 'podcastepisodes', 'webinars', 'registrants', 'certificates', 'meetings', 'assets', 'whiteboards', 'quotecards', 'clippresets', 'streamreports', 'interactions', 'slidenotes']) {
    t(`${name} is backed up`, keptCollections().includes(name));
  }
  t('TakeAvSignals left out as a rebuildable cache', LEFT_OUT_COLLECTIONS.takeavsignals?.startsWith('cache'));
  t('every left-out entry says why (cache, sign-ins or short-lived)', Object.values(LEFT_OUT_COLLECTIONS).every((r) => /^(cache|sign-ins|short-lived):/.test(r)));
  t('groups are not empty', Object.values(KEPT_COLLECTIONS).every((g) => g.length > 0));

  const args = dumpArgs('mongodb://u:p@db.example:27017/cue?authSource=admin', '/tmp/x.gz');
  t('mongodump names the database', args.includes('--db=cue'), args);
  t('one --excludeCollection per left-out collection', leftOutCollections().every((c) => args.includes(`--excludeCollection=${c}`)) && args.filter((a) => a.startsWith('--excludeCollection=')).length === leftOutCollections().length);
  t('mongodump still gzips to the archive', args.includes('--gzip') && args.includes('--archive=/tmp/x.gz'));

  // The restore drill's per-collection comparison.
  const c = compareCounts({ users: 400, comments: 50, webinars: 3 }, { users: 397, comments: 50, webinars: 3, takeavsignals: 9 });
  t('drill: counts within slack pass', c.problems.length === 0, c.problems);
  t('drill: a row per collection, sorted', c.rows.map((r) => r.name).join() === 'comments,takeavsignals,users,webinars', c.rows);
  t('drill: left-out collection in an older backup is a note, not a failure', c.rows.find((r) => r.name === 'takeavsignals')?.ok === true && Boolean(c.rows.find((r) => r.name === 'takeavsignals')?.note));
  const bad = compareCounts({ users: 397, approvals: 12 }, { users: 297 });
  t('drill: a big drop fails naming the collection', bad.problems.includes('users: 297 restored, 397 at backup'), bad.problems);
  t('drill: a missing collection fails', bad.problems.includes('approvals missing from the restore'), bad.problems);
  t('drill: slack is max(5, 1%)', countSlack(10) === 5 && countSlack(10_000) === 100);

  process.stdout.write(`\n${n - fail} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main().catch((e: Error) => { process.stderr.write(`${e.stack}\n`); process.exit(1); });
