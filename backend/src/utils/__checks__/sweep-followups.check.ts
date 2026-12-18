// Regression checks for the follow-ups left open by the security sweep of
// 2026-12-17: pure rules plus source scans that keep the wiring in place.
// The parts that need Mongo and Redis are in
// services/__checks__/sweep-followups-db.check.ts.
//
//   run (from backend/):  npx tsx src/utils/__checks__/sweep-followups.check.ts
//
// Needs nothing running.

import fs from 'node:fs';
import path from 'node:path';
import { mayRemoveMarker } from '../markerRules';
import { sharedSecretOk } from '../sharedSecret';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};
const SRC = path.join(__dirname, '..', '..');
const src = (rel: string): string => fs.readFileSync(path.join(SRC, rel), 'utf8');
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';

function markers(): void {
  t('marker: the host removes anyone\'s mark', mayRemoveMarker('host', A, B));
  t('marker: a producer removes their own', mayRemoveMarker('producer', A, A));
  t('marker: a producer cannot remove the host\'s or another producer\'s', !mayRemoveMarker('producer', A, B));
  t('marker: guests and strangers remove nothing', !mayRemoveMarker('guest', A, A) && !mayRemoveMarker(null, A, A));
  t('marker: a producer with no id removes nothing', !mayRemoveMarker('producer', undefined, A));
  const h = src('socket/handlers/markerHandlers.ts');
  const remove = h.slice(h.indexOf("'marker:remove'"));
  t('marker: the remove handler asks mayRemoveMarker', remove.includes('mayRemoveMarker('));
  t('marker: the delete is bound to the author', /findOneAndDelete\(\{[^}]*userId/.test(remove));
}

function transcriptionSecret(): void {
  t('secret: the right one passes', sharedSecretOk('s3cret', 's3cret', true) && sharedSecretOk('s3cret', 's3cret', false));
  t('secret: a wrong or missing one is refused', !sharedSecretOk('s3cret', 'nope', false) && !sharedSecretOk('s3cret', undefined, true) && !sharedSecretOk('s3cret', ['s3cret'], true));
  t('secret: none set fails closed in production', !sharedSecretOk('', 'anything', true) && !sharedSecretOk('', undefined, true));
  t('secret: none set still works in development', sharedSecretOk('', undefined, false));
  const ctl = src('controllers/transcriptionController.ts');
  t('secret: the progress route asks sharedSecretOk', ctl.includes("sharedSecretOk(env.TRANSCRIPTION_WEBHOOK_SECRET, req.headers['x-webhook-secret']"));
  t('secret: no skip when the secret is empty', !/env\.TRANSCRIPTION_WEBHOOK_SECRET &&/.test(ctl));
  t('secret: required by config in production', /TRANSCRIPTION_WEBHOOK_SECRET: IS_PROD \? required\('TRANSCRIPTION_WEBHOOK_SECRET'\)/.test(src('config/envGroups/ai.ts')));
}

function publicLimits(): void {
  const routes: Array<[string, RegExp]> = [
    ['embed read', /embedRouter\.get\('\/:embedId', embedReadLimiter, getEmbed\)/],
    ['embed frame', /embedRouter\.get\('\/:embedId\/frame', embedReadLimiter, getFrame\)/],
  ];
  const growth = src('routes/growthRoutes.ts');
  for (const [name, re] of routes) t(`limits: ${name} is rate limited`, re.test(growth));
  t('limits: setup asset files are rate limited', /router\.get\('\/assets\/:file', setupAssetReadLimiter, serveSetupAsset\)/.test(src('routes/setupRoutes.ts')));
  t('limits: avatar files are rate limited', /router\.get\('\/avatar\/:file', avatarReadLimiter, serveAvatar\)/.test(src('routes/userRoutes.ts')));
  t('limits: the join-by-link read is rate limited', /router\.get\('\/join\/:token', joinLinkReadLimiter,/.test(src('routes/sessionRoutes.ts')));
  const lim = src('middleware/publicPageLimits.ts');
  const names = [...lim.matchAll(/limiter\('([a-z-]+)', (\d+)/g)];
  t('limits: four named stores, each its own name', names.length === 4 && new Set(names.map((m) => m[1])).size === 4);
  t('limits: generous (300+ per 15 minutes)', names.every((m) => Number(m[2]) >= 300));
}

markers();
transcriptionSecret();
publicLimits();

process.stdout.write(failed ? `\n${failed} failed\n` : '\nALL PASS\n');
process.exit(failed ? 1 : 0);
