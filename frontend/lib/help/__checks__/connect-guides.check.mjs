// How to connect guides (lib/help) against the connect buttons that open them.
//
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/help/__checks__/connect-guides.check.mjs
//
// Asserts: every guide id is valid and unique and every guide is complete
// (title, summary, where, steps; a status note unless it works today); every
// related id exists; every setup stream platform, every Go live platform and
// every publishing platform has its guide; publishing guides never say
// "works" (they need server keys) and platforms Cue cannot post to are "not
// yet"; every connect point names real guides and every wired one shows a How
// to connect link in its file; every guide id used in code exists; every guide
// is reachable from some connect point.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONNECT_POINTS, GROUP_LABEL, GUIDE_ID, socialGuideId, streamGuideId } from '../connectGuideTypes.ts';
import { STREAM_GUIDES } from '../guidesStream.ts';
import { ACCOUNT_GUIDES } from '../guidesAccounts.ts';
import { PLATFORMS as SETUP_PLATFORMS } from '../../../components/tape/setups/platforms.ts';

const fe = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (rel) => fs.readFileSync(path.join(fe, rel), 'utf8');

let n = 0;
let fail = 0;
const t = (name, ok, extra) => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

const guides = [...STREAM_GUIDES, ...ACCOUNT_GUIDES];
const ids = new Set(guides.map((g) => g.id));

t('guide ids are unique', ids.size === guides.length, guides.length - ids.size);
t('every guide id is lowercase words with dashes', guides.every((g) => GUIDE_ID.test(g.id)), guides.filter((g) => !GUIDE_ID.test(g.id)).map((g) => g.id));
const incomplete = guides.filter((g) => !g.title || !g.summary || !g.where || !g.steps.length || !GROUP_LABEL[g.group] || g.steps.some((s) => !s.trim()) || g.fixes.some((f) => !f.see || !f.fix));
t('every guide has a title, summary, where, steps and a known group', incomplete.length === 0, incomplete.map((g) => g.id));
const silent = guides.filter((g) => g.status !== 'works' && !g.statusNote);
t('a guide that does not work today says why', silent.length === 0, silent.map((g) => g.id));
const badRelated = guides.flatMap((g) => (g.related ?? []).filter((r) => !ids.has(r) || r === g.id).map((r) => `${g.id} -> ${r}`));
t('every related guide exists', badRelated.length === 0, badRelated);

const missingSetup = SETUP_PLATFORMS.filter((p) => !ids.has(streamGuideId(p)));
t(`every setup stream platform has a guide (${SETUP_PLATFORMS.length})`, missingSetup.length === 0, missingSetup);

const goLiveUnion = read('components/studio/modals/liveStreamPlatforms.tsx').match(/export type Platform = ([^;]+);/);
const goLive = goLiveUnion ? [...goLiveUnion[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]) : [];
t(`every Go live platform has a guide (${goLive.length})`, goLive.length > 0 && goLive.every((p) => ids.has(streamGuideId(p))), goLive.filter((p) => !ids.has(streamGuideId(p))));

const socialApi = read('lib/social/socialApi.ts');
const socialUnion = socialApi.match(/export type SocialPlatform = ([^;]+);/);
// Publishing platforms only: PublishPlatform leaves out the live-only ones (Twitch has its stream guide).
const liveOnlyUnion = socialApi.match(/export type PublishPlatform = Exclude<SocialPlatform, ([^>]+)>;/);
const liveOnly = liveOnlyUnion ? [...liveOnlyUnion[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]) : [];
const connectable = socialUnion ? [...socialUnion[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]) : [];
const social = connectable.filter((p) => !liveOnly.includes(p));
t(`every publishing platform has a guide (${social.length})`, social.length > 0 && social.every((p) => ids.has(socialGuideId(p))), social);
const overclaim = social.map(socialGuideId).filter((id) => guides.find((g) => g.id === id)?.status === 'works');
t('publishing guides do not say "works today" (they need server keys)', overclaim.length === 0, overclaim);
// Connectable but not for posting (Twitch: live and alerts) is not "not yet".
const notYet = guides.filter((g) => g.group === 'social' && !connectable.includes(g.id.replace(/^social-/, '')) && g.status !== 'not-yet');
t('platforms Cue cannot post to are "not available yet"', notYet.length === 0, notYet.map((g) => g.id));
t('signing in to a stream channel is not claimed', guides.find((g) => g.id === 'stream-account-sign-in')?.status === 'not-yet');

const unknownPointGuides = CONNECT_POINTS.flatMap((p) => p.guides.filter((g) => !ids.has(g)).map((g) => `${p.where}: ${g}`));
t('every connect point names real guides', unknownPointGuides.length === 0, unknownPointGuides);
const unwired = CONNECT_POINTS.filter((p) => p.wired).filter((p) => {
  if (!p.file || !p.match || !fs.existsSync(path.join(fe, p.file))) return true;
  const src = read(p.file);
  return !src.includes(p.match) || !(src.includes('<HowToConnect') || src.includes('guidePath('));
});
t(`every wired connect point shows a How to connect link (${CONNECT_POINTS.filter((p) => p.wired).length})`, unwired.length === 0, unwired.map((p) => p.where));
t('every unwired connect point says what is left', CONNECT_POINTS.filter((p) => !p.wired).every((p) => p.followUp));

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.') || e.name === '__checks__') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(e.name)) out.push(full);
  }
  return out;
}
const used = [];
for (const f of [...walk(path.join(fe, 'components')), ...walk(path.join(fe, 'app'))]) {
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(/<HowToConnect[^>]*\bguide="([^"]+)"/g)) used.push([path.relative(fe, f), m[1]]);
  for (const m of src.matchAll(/guidePath\('([^']+)'\)/g)) used.push([path.relative(fe, f), m[1]]);
}
const badUse = used.filter(([, id]) => !ids.has(id));
t(`every guide id used in code exists (${used.length} uses)`, used.length > 0 && badUse.length === 0, badUse);

const reachable = new Set(CONNECT_POINTS.flatMap((p) => p.guides));
const orphans = guides.filter((g) => !reachable.has(g.id) && !guides.some((o) => o.related?.includes(g.id)));
t('every guide is reachable from a connect point or another guide', orphans.length === 0, orphans.map((g) => g.id));

process.stdout.write(`\n${n - fail}/${n} passed, ${guides.length} guides, ${CONNECT_POINTS.length} connect points\n`);
process.exit(fail ? 1 : 0);
