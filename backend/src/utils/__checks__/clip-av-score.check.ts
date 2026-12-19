// Pure check for how sound and picture moments change clip candidates
// (utils/clipAvScore.ts in services/clipDetectionService.ts detectClips) and
// for the transcript-timing signals (utils/avTalk.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/clip-av-score.check.ts
//
// Asserts: no moments leaves every candidate exactly as before; a laugh in an
// otherwise even take lifts the window holding it to the top with "laughter"
// first in its reasons; points per kind follow the weights, take the best
// moment of a kind once, and stop at the cap; a laugh just after a window's
// last word counts for it, one far away does not; weights from env JSON
// override, ignore junk, and 0 turns a kind off; fast talk and quick turns are
// found where planted and not in even talk; reasons read in order.

import { detectClips } from '../../services/clipDetectionService';
import type { ITranscriptWord } from '../../models/Transcript';
import { AV_CAP, avHit, DEFAULT_AV_WEIGHTS, parseAvWeights, reasonsFor } from '../clipAvScore';
import { detectFastTalk, detectQuickTurns } from '../avTalk';
import { mergeEvents, type AvEvent } from '../avEvents';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const filler = 'so anyway we were just going through the usual things and it was fine and normal and nothing much happened at all';

/** Even talk at one pace, speakers alternating every `turnEvery` words when given. */
function even(seconds: number, wpm: number, turnEvery = 0): ITranscriptWord[] {
  const per = 60 / wpm;
  const text = filler.split(' ');
  const out: ITranscriptWord[] = [];
  for (let t = 0, i = 0; t + per <= seconds; t += per, i++) {
    const speaker = turnEvery ? (Math.floor(i / turnEvery) % 2 ? 'B' : 'A') : undefined;
    out.push({ start: Number(t.toFixed(3)), end: Number((t + per * 0.9).toFixed(3)), text: text[i % text.length], confidence: 0.95, ...(speaker ? { speaker } : {}) });
  }
  return out;
}

const ev = (kind: AvEvent['kind'], startSec: number, endSec: number, strength = 1): AvEvent => ({ kind, startSec, endSec, strength });

function scoringChecks(): void {
  const words = even(240, 140);
  const plain = detectClips(words, 240, 5);
  const none = detectClips(words, 240, 5, [], { events: [] });
  check(JSON.stringify(plain) === JSON.stringify(none), 'no moments: candidates exactly as without signals');
  check(plain.every((c) => c.signals.avBoost === undefined && c.signals.av === undefined), 'no moments: no sound/picture fields on signals');

  const laughAt = 150;
  const withLaugh = detectClips(words, 240, 5, [], { events: [ev('laughter', laughAt, laughAt + 1.5)] });
  const top = withLaugh[0];
  check(top.startSec <= laughAt && top.endSec + 1.5 >= laughAt, 'the window holding the laugh comes first', { start: top.startSec, end: top.endSec });
  check(top.reasons[0] === 'laughter', '"laughter" leads its reasons', top.reasons);
  check(top.signals.av?.laughter === DEFAULT_AV_WEIGHTS.laughter && top.signals.avBoost === DEFAULT_AV_WEIGHTS.laughter, 'a clear laugh is worth its full weight', top.signals);
  check(top.score === Math.min(100, plain.find((c) => c.startSec === top.startSec && c.endSec === top.endSec)?.score ?? -1) + DEFAULT_AV_WEIGHTS.laughter
    || !plain.some((c) => c.startSec === top.startSec && c.endSec === top.endSec), 'score is the transcript score plus the points');
  const mid = laughAt + 0.75;
  check(withLaugh.every((c) => c.reasons.includes('laughter') === (mid >= c.startSec - 0.5 && mid <= c.endSec + 1.5)), 'only windows holding the laugh say laughter');

  const off = detectClips(words, 240, 5, [], { events: [ev('laughter', laughAt, laughAt + 1.5)], weights: { ...DEFAULT_AV_WEIGHTS, laughter: 0 } });
  check(JSON.stringify(off) === JSON.stringify(plain), 'weight 0 turns a kind off');

  const h = avHit(10, 40, [ev('laughter', 20, 21, 0.5), ev('laughter', 30, 31, 1), ev('laughter', 32, 33, 1)]);
  check(h.parts.laughter === DEFAULT_AV_WEIGHTS.laughter && h.boost === DEFAULT_AV_WEIGHTS.laughter, 'the best moment of a kind counts once', h);
  const half = avHit(10, 40, [ev('loud', 20, 21, 0.5)]);
  check(half.parts.loud === Math.round(DEFAULT_AV_WEIGHTS.loud * 0.5), 'points scale with strength', half);
  const all = avHit(10, 40, (['laughter', 'applause', 'loud', 'lively', 'gesture', 'motion', 'fastTalk'] as const).map((k) => ev(k, 20, 22)));
  check(all.boost === AV_CAP, `all kinds together stop at ${AV_CAP}`, all);
  check(avHit(10, 40, [ev('laughter', 40.2, 41.6)]).boost > 0, 'a laugh just after the last word counts for the window');
  check(avHit(10, 40, [ev('laughter', 45, 46)]).boost === 0, 'a laugh well after the window does not');
}

function weightChecks(): void {
  check(JSON.stringify(parseAvWeights('')) === JSON.stringify(DEFAULT_AV_WEIGHTS), 'empty weights: the defaults');
  check(JSON.stringify(parseAvWeights('{nope')) === JSON.stringify(DEFAULT_AV_WEIGHTS), 'broken JSON: the defaults');
  const w = parseAvWeights('{"laughter":20,"motion":0,"loud":-3,"lively":"x","bogus":9,"applause":500}');
  check(w.laughter === 20 && w.motion === 0, 'valid overrides apply', w);
  check(w.loud === DEFAULT_AV_WEIGHTS.loud && w.lively === DEFAULT_AV_WEIGHTS.lively, 'negative and non-number weights are ignored', w);
  check(w.applause === 50 && !('bogus' in w), 'weights are capped at 50 and unknown kinds dropped', w);
}

function talkChecks(): void {
  const slow = even(60, 140);
  const fast = even(10, 260).map((x) => ({ ...x, start: x.start + 60, end: x.end + 60 }));
  const tail = even(60, 140).map((x) => ({ ...x, start: x.start + 70, end: x.end + 70 }));
  const words = [...slow, ...fast, ...tail];
  const ft = detectFastTalk(words);
  check(ft.length === 1 && ft[0].startSec >= 54 && ft[0].endSec <= 76, 'the fast stretch at 60-70 s is found, once', ft);
  check(detectFastTalk(even(120, 140)).length === 0, 'even talk has no fast stretch');

  const monologue = even(60, 150, 0);
  const longTurns = even(60, 150, 40);
  const quick = [...longTurns, ...even(20, 150, 4).map((x) => ({ ...x, start: x.start + 60, end: x.end + 60 }))];
  check(detectQuickTurns(monologue).length === 0, 'one speaker has no back-and-forth');
  check(detectQuickTurns(longTurns).length === 0, 'long turns are not lively');
  const qt = detectQuickTurns(quick);
  check(qt.length === 1 && qt[0].kind === 'lively' && qt[0].startSec >= 50 && qt[0].people === 2, 'quick turns at 60-80 s are a lively exchange', qt);

  const merged = mergeEvents([ev('loud', 1, 2, 0.4), ev('loud', 2.5, 3, 0.9), ev('loud', 10, 11, 0.2)]);
  check(merged.length === 2 && merged[0].endSec === 3 && merged[0].strength === 0.9, 'nearby moments of a kind merge, keeping the strongest', merged);
}

function reasonChecks(): void {
  const r = reasonsFor({ hookCount: 1, questionCount: 2, paceRatio: 1.3, av: { loud: 4, laughter: 14, lively: 8 } }, true);
  check(JSON.stringify(r) === JSON.stringify(['marked by host', 'laughter', 'lively exchange', 'loud moment', 'strong opening line', '2 questions', 'brisk delivery']), 'reasons: mark, moments by points, then what was said', r);
  check(reasonsFor({ hookCount: 0, questionCount: 0, paceRatio: 1 }).length === 0, 'nothing notable: no reasons');
  check(!reasonsFor({ hookCount: 0, questionCount: 0, paceRatio: 1.5, av: { fastTalk: 3 } }).includes('brisk delivery'), 'fast talking is not said twice');
}

scoringChecks();
weightChecks();
talkChecks();
reasonChecks();
process.stdout.write(`clip-av-score: ${pass} passed, ${fail} failed\n`);
if (fail) process.exit(1);
