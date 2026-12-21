// How to connect guides (lib/help) against the connect buttons that open them.
//
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/help/__checks__/connect-guides.check.mjs
//
// Asserts: every guide id is valid and unique and every guide is complete
// (title, summary, where, steps; a status note unless it works today); a
// guide that works today shows no status chip, only the exceptions do; every
// related id exists; every setup stream platform, every Go live platform and
// every publishing platform has its guide; publishing guides never say
// "works" (they need server keys) and platforms Cue cannot post to are "not
// yet"; no guide says "not available" about a platform the backend can
// already connect (a registered publish adapter in platformRegistry.ts, going
// live by signing in in social/types.ts, or an alert source); every connect point names real guides and every wired one shows a How
// to connect link in its file; every guide id used in code exists; every guide
// is reachable from some connect point.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONNECT_POINTS, GROUP_LABEL, GUIDE_ID, STATUS_LABEL, socialGuideId, statusChip, streamGuideId } from '../connectGuideTypes.ts';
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
// Owner, 2026-12-21: no "Works today" chip; only the exceptions get one.
t('a guide that works today has no status chip', statusChip('works') === null && !Object.values(STATUS_LABEL).some((l) => /works today/i.test(l)));
t('every exception has a chip', statusChip('server-setup') === STATUS_LABEL['server-setup'] && statusChip('not-yet') === STATUS_LABEL['not-yet']);
const chipSaysWorksToday = ['components/tape/help/ConnectHelpPages.tsx', 'components/tape/help/GuideBody.tsx', 'components/tape/help/ConnectGuidePanel.tsx'].filter((f) => /Works today/.test(read(f)));
t('no help screen spells out "Works today"', chipSaysWorksToday.length === 0, chipSaysWorksToday);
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

// What the backend can connect today, read from its source so a guide cannot fall behind it.
const backendSrc = (rel) => fs.readFileSync(path.join(fe, '../backend/src', rel), 'utf8');
const registry = backendSrc('services/social/platformRegistry.ts').match(/createRegistry\(\[([^\]]+)\]\)/);
const publishAdapters = registry ? registry[1].split(',').map((x) => x.trim()).filter(Boolean) : [];
const liveFn = backendSrc('services/social/types.ts').match(/export const isLivePlatform = [^;]+;/);
const liveConnect = liveFn ? [...liveFn[0].matchAll(/'([a-z]+)'/g)].map((m) => m[1]) : [];
const alertList = read('lib/alerts/sourceStatus.ts').match(/SOURCE_PLATFORMS = \[([^\]]+)\]/);
const alertSources = alertList ? [...alertList[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]) : [];
t(`backend lists read (${publishAdapters.length} publish adapters, ${liveConnect.length} live connects, ${alertSources.length} alert sources)`,
  publishAdapters.length > 0 && liveConnect.length > 0 && alertSources.length > 0, { publishAdapters, liveConnect, alertSources });
const NOT_AVAILABLE = /not available|not-yet|when it arrives|cannot post to/i;
const said = (g) => [g.summary, g.statusNote ?? '', g.where].join(' ');
// Guide -> platforms it is about, for each thing the backend can connect.
const about = [
  ...publishAdapters.map((p) => [socialGuideId(p), p]),
  ...liveConnect.flatMap((p) => [[socialGuideId(p), p], [streamGuideId(p), p], ['stream-account-sign-in', p]]),
  ...alertSources.filter((p) => p === 'twitch' || p === 'youtube').map((p) => ['alerts-direct', p]),
];
const stale = about.filter(([id]) => {
  const g = guides.find((x) => x.id === id);
  return !g || g.status === 'not-yet' || NOT_AVAILABLE.test(said(g));
}).map(([id, p]) => `${id} (${p})`);
t('no guide says "not available" for a platform the backend can connect', stale.length === 0, [...new Set(stale)]);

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
