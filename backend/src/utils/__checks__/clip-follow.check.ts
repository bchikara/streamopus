// Standalone check for Follow the speaker keyframes and the longer clip limits.
//
//   run (from backend/):  npx tsx src/utils/__checks__/clip-follow.check.ts
//
// Asserts: crop positions from seats; smoothstep between keys; talk merged into stretches by speaker;
// interjections never take the picture; every shot is held at least minHoldSec (fast exchanges do
// not jitter); moves inside the still zone are not made; a clip's keys start and end on the take's
// curve; the ffmpeg expression gives the same positions as biasAt; speakers matched to people by
// name; stage seats left to right; the render-is-current rules for Follow; and the clip length
// limits (10 min only when every chosen platform takes it, 3 min otherwise).

import {
  FOLLOW_RULES, biasAt, biasFor, clipKeys, faceCropKeys, keysFromShots, matchSpeakers, peopleSeen, shotsFrom,
  speakerCropKeys, stageSeats, talksFromWords, windowOf, type CropKey, type Seat, type Talk,
} from '../clipFollow';
import { CLIP_LONG_MAX_SEC, CLIP_SHORT_MAX_SEC, DEFAULT_TARGETS, clipMaxSec, lengthWarning, type Target } from '../platformFormats';
import { followExpression } from '../../services/clipRenderService';
import { CLIP_MAX_SEC, effectiveClip, validateRange } from '../../services/clipAdjustService';
import { renderMatches } from '../../services/clipFormatService';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const near = (a: number, b: number, eps = 1e-3) => Math.abs(a - b) <= eps;
const t = (platform: Target['platform'], aspect: Target['aspect']): Target => ({ platform, aspect });

// Crop positions and the curve.
const w916 = windowOf(1920, 1080, 9, 16);
check(near(w916, 0.316, 0.001), '9:16 of 16:9 shows about a third of the width', w916);
check(windowOf(1080, 1920, 9, 16) === 1, 'an upright picture has no slack');
check(biasFor(0.5, w916) === 0.5 && biasFor(0, w916) === 0 && biasFor(1, w916) === 1, 'centre, flush left, flush right');
check(biasFor(0.3, 1) === 0.5, 'no slack: centred');
const curve: CropKey[] = [[1, 0.2], [2, 0.8]];
check(biasAt(curve, 0) === 0.2 && biasAt(curve, 3) === 0.8, 'held before the first key and after the last');
check(near(biasAt(curve, 1.5), 0.5), 'half way at the middle of a move');
check(biasAt(curve, 1.1) - 0.2 < 0.03 * 0.6 + 0.01, 'eases in (slow start)', biasAt(curve, 1.1));
check(biasAt([], 5, 0.7) === 0.7, 'no keys: the fixed crop');

// Talk from words.
const who = new Map([['Ana', 'a'], ['Ben', 'b']]);
const talks = talksFromWords([
  { start: 0, end: 0.4, speaker: 'Ana' }, { start: 0.6, end: 1.2, speaker: 'Ana' }, { start: 3, end: 3.5, speaker: 'Ana' },
  { start: 1.3, end: 1.8, speaker: 'Ben' }, { start: 2, end: 2.2, speaker: 'Nobody' },
], who);
check(talks.length === 3 && talks[0].person === 'a' && talks[0].end === 1.2, 'words close together are one stretch', talks);
check(talks.some((x) => x.person === 'a' && x.start === 3), 'a long pause starts a new stretch');
check(!talks.some((x) => x.person !== 'a' && x.person !== 'b'), 'unknown speakers are left out');

// Shots: interjections, hold, lead.
const seats: Seat[] = [{ id: 'a', x: 0.25 }, { id: 'b', x: 0.75 }];
const longA: Talk = { person: 'a', start: 0, end: 10 };
const shots1 = shotsFrom([longA, { person: 'b', start: 4, end: 4.5 }, { person: 'b', start: 10.2, end: 20 }]);
check(shots1.length === 2 && shots1[1].person === 'b' && near(shots1[1].at, 10.2 - FOLLOW_RULES.leadSec), 'an interjection does not take the picture; the cut leads the first word', shots1);
const fast: Talk[] = [];
for (let i = 0; i < 20; i++) fast.push({ person: i % 2 ? 'b' : 'a', start: i * 1.2, end: i * 1.2 + 1.1 });
const shots2 = shotsFrom(fast);
check(shots2.every((s, i) => i === 0 || s.at - shots2[i - 1].at >= FOLLOW_RULES.minHoldSec - 1e-9), 'every shot is held at least the minimum', shots2);
check(shots2.length < fast.length / 2, 'fast exchanges switch far less often than people talk', shots2.length);
const keys2 = keysFromShots(shots2, seats, w916);
const moves = keys2.filter((k, i) => i > 0 && k[1] !== keys2[i - 1][1]);
check(moves.every((k, i) => i === 0 || k[0] - moves[i - 1][0] >= FOLLOW_RULES.minHoldSec - 1e-6), 'moves are at least the hold apart (no jitter)', keys2);
check(keys2.every((k, i) => i === 0 || k[0] > keys2[i - 1][0]), 'keys are in time order');
const still = keysFromShots([{ at: 0, person: 'a' }, { at: 5, person: 'b' }], [{ id: 'a', x: 0.5 }, { id: 'b', x: 0.51 }], w916);
check(still.length === 1, 'a move inside the still zone is not made', still);
check(speakerCropKeys([longA], seats, w916).length === 0, 'one person talking: no follow');
check(speakerCropKeys([longA, { person: 'b', start: 12, end: 20 }], seats, 1).length === 0, 'no slack: no follow');

// A clip's keys.
const take = speakerCropKeys([longA, { person: 'b', start: 12, end: 20 }], seats, w916);
const inClip = clipKeys(take, 5, 15);
check(inClip[0][0] === 0 && inClip[inClip.length - 1][0] === 10, 'clip keys run from 0 to the clip length', inClip);
check(near(inClip[0][1], biasAt(take, 5)) && near(inClip[inClip.length - 1][1], biasAt(take, 15)), 'they start and end on the take\'s curve');
check(clipKeys(take, 0, 5).length === 0, 'no move inside the clip: the fixed crop');

// The ffmpeg expression is the same curve.
const expr = followExpression(inClip);
const asJs = (e: string, at: number): number => {
  const src = e.replace(/\\,/g, ',').replace(/\bt\b/g, String(at));
  return new Function('clip', 'gte', `return ${src};`)(
    (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x)), (a: number, b: number) => (a >= b ? 1 : 0),
  ) as number;
};
check(expr !== null && [0, 6.6, 6.8, 7, 7.3, 10].every((at) => near(asJs(expr, at), biasAt(inClip, at), 2e-3)), 'expression equals biasAt', expr);
const back = followExpression([[0, 0.9], [1, 0.1]]);
check(back !== null && near(asJs(back, 0.5), 0.5, 2e-3) && near(asJs(back, 1), 0.1, 2e-3), 'moving back (negative step) too');
check(followExpression([[0, 0.5], [3, 0.5]]) === null, 'still keys: no expression');

// Faces (one wide camera).
const two = Array.from({ length: 30 }, (_, i) => ({ t: i / 3, faces: [[0.2, 0.4, 0.08, 0.12], [0.8, 0.4, 0.06, 0.1]] as Array<[number, number, number, number]> }));
check(peopleSeen(two) === 2 && peopleSeen(two.map((s) => ({ ...s, faces: s.faces.slice(0, 1) }))) === 1, 'counts the people a camera usually shows');
const fk = faceCropKeys(two, w916);
check(fk.length >= 1 && fk[0][1] < 0.3, 'faces: frames the main (largest) face', fk);

// Speakers by name, and seats.
const people = [{ id: 'p1', name: 'Sam Lee' }, { id: 'p2', name: 'Sam Lee' }, { id: 'p3', name: 'Ana' }];
const m = matchSpeakers(['Sam Lee', 'Sam Lee 2', 'Ana Ruiz'], people);
check(m.get('Sam Lee') === 'p1' && m.get('Sam Lee 2') === 'p2' && m.get('Ana Ruiz') === 'p3', 'numbered names and unique first names', [...m]);
const st = stageSeats(['x', 'y']);
check(st[0].x < 0.5 && st[1].x > 0.5 && near(st[0].x + st[1].x, 1, 0.01), 'two people sit left and right of the stage', st);

// Render current with Follow.
const r = { startSec: 0, endSec: 10, cropBias: 0.5, aspect: '9:16' };
const cutDefault = effectiveClip({ startSec: 0, endSec: 10 });
const cutOff = effectiveClip({ startSec: 0, endSec: 10, follow: false });
const cutOn = effectiveClip({ startSec: 0, endSec: 10, follow: true });
check(cutDefault.follow && !cutDefault.followSet && !cutOff.follow && cutOff.followSet, 'follow is on by default; turning it off is the person\'s choice');
check(renderMatches(r, cutDefault) && renderMatches(r, cutOff) && !renderMatches(r, cutOn), 'a file made before Follow is current until the person turns it on');
check(renderMatches({ ...r, follow: true }, cutDefault) && !renderMatches({ ...r, follow: true }, cutOff), 'a followed file is out of date once Follow is off');
check(renderMatches({ ...r, aspect: '16:9', follow: true }, cutOff), 'wide files never follow, so the setting does not matter');

// Longer clips.
check(CLIP_MAX_SEC === 600 && CLIP_LONG_MAX_SEC === 600 && CLIP_SHORT_MAX_SEC === 180, 'ceilings: 10 min, 3 min short-form');
check(clipMaxSec([...DEFAULT_TARGETS]) === 180, 'default vertical apps: 3 min');
check(clipMaxSec([t('youtube', '16:9')]) === 600 && clipMaxSec([t('tiktok', '9:16'), t('linkedin', '1:1')]) === 600, 'YouTube, TikTok, LinkedIn: 10 min');
check(clipMaxSec([t('tiktok', '9:16'), t('shorts', '9:16')]) === 180, 'TikTok with Shorts: 3 min');
check(clipMaxSec([t('youtube', '16:9'), t('instagram', '4:5')]) === 180, 'a short platform keeps the 3 min limit (warned below that)');
check(clipMaxSec([]) === 180, 'no targets: 3 min');
check(validateRange(0, 480, 1000, 600).ok && !validateRange(0, 480, 1000, 180).ok, 'an 8-minute clip: allowed for long platforms only');
const refused = validateRange(0, 200, 1000, 180);
check(!refused.ok && refused.message.includes('3 min'), 'refusal names the limit', refused);
check(!validateRange(0, 601, 1000).ok && validateRange(0, 600, 1000).ok, 'never over 10 min');
check(lengthWarning(480, [t('tiktok', '9:16')]) === null, 'TikTok takes 8 minutes');
check(lengthWarning(480, [t('tiktok', '9:16'), t('x', '16:9')]) === 'X takes up to 2 min 20 sec. This clip is 8 min.', 'X warns at 8 minutes', lengthWarning(480, [t('tiktok', '9:16'), t('x', '16:9')]));

process.stdout.write(`${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
