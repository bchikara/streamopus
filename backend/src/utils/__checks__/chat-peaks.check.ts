// Standalone check for chat peak detection (utils/chatPeaks.ts) and its place in the clip score
// (utils/clipScoreModel.ts `chat`).
//
//   run (from backend/):  npx tsx src/utils/__checks__/chat-peaks.check.ts
//
// Asserts: the baseline is messages per 10 s window over the recorded time; a burst well above
// it is a peak at the window it starts in, neighbouring busy windows join into one peak with the
// busiest window's count and ratio; steady chat, a take with almost no chat, and a burst below
// the minimum are not peaks; bad numbers are ignored; at most CHAT_PEAK_MAX are kept (the
// strongest, in time order); a clip holds a peak that starts inside it or within the lag after
// it; the chat signal only ever lifts a score and adds the "chat spiked here" chip.

import { baselinePerWindow, detectChatPeaks, peakForClip } from '../chatPeaks';
import { CHAT_PEAK_MAX } from '../../config/liveInsightLimits';
import { scoreClip } from '../clipScoreModel';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (ok) passed++; else failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

/** One message every `everyMs` over [fromMs, toMs). */
const steady = (fromMs: number, toMs: number, everyMs: number): number[] => {
  const out: number[] = [];
  for (let x = fromMs; x < toMs; x += everyMs) out.push(x);
  return out;
};

t('baseline: 60 messages over 10 minutes = 1 per window', baselinePerWindow(60, 600_000) === 1);
t('baseline without chat is 0', baselinePerWindow(0, 600_000) === 0 && baselinePerWindow(10, 0) === 0);

// Ten minutes at one message per 10 s, then 12 messages in 40-50 s and 8 in 50-60 s.
const burst = [...steady(0, 600_000, 10_000), ...steady(40_000, 50_000, 800), ...steady(50_000, 60_000, 1200)];
const base = baselinePerWindow(burst.length, 600_000);
const peaks = detectChatPeaks(burst, 600_000, base);
t('one peak for the burst', peaks.length === 1, JSON.stringify(peaks));
t('peak starts at the burst\'s window', peaks[0]?.atMs === 40_000 && peaks[0]?.endMs === 60_000, JSON.stringify(peaks[0]));
t('busiest window counted', peaks[0]?.count === 14, JSON.stringify(peaks[0]));
t('ratio against the baseline', Math.abs((peaks[0]?.ratio ?? 0) - Number((14 / base).toFixed(1))) < 0.01, `${peaks[0]?.ratio} vs ${base}`);

t('steady chat has no peaks', detectChatPeaks(steady(0, 600_000, 2000), 600_000, baselinePerWindow(300, 600_000)).length === 0);
t('almost no chat: four messages at once are not a peak', detectChatPeaks([1000, 1100, 1200, 1300], 600_000, baselinePerWindow(4, 600_000)).length === 0);
t('five at once in a quiet take are', detectChatPeaks([1000, 1100, 1200, 1300, 1400], 600_000, baselinePerWindow(5, 600_000)).length === 1);
t('empty take', detectChatPeaks([], 600_000, 0).length === 0);
t('bad numbers ignored', detectChatPeaks([Number.NaN, -5, Infinity, 1, 2, 3, 4, 5], 60_000, 0.1).length === 1);
t('a broken length never makes a huge table', detectChatPeaks([1, 2, 3, 4, 5], 1e15, 0.1).length === 1);

// Many separate bursts: only the strongest CHAT_PEAK_MAX, back in time order.
const many: number[] = [];
for (let i = 0; i < CHAT_PEAK_MAX + 10; i++) for (let k = 0; k < 5 + (i % 7); k++) many.push(i * 60_000 + k * 100);
const capped = detectChatPeaks(many, (CHAT_PEAK_MAX + 10) * 60_000, 0.2);
t('at most CHAT_PEAK_MAX kept', capped.length === CHAT_PEAK_MAX, `${capped.length}`);
t('kept in time order', capped.every((p, i) => i === 0 || p.atMs > capped[i - 1].atMs));
t('the weakest are the ones dropped', Math.min(...capped.map((p) => p.count)) >= 5);

const p = { atMs: 40_000, endMs: 60_000, count: 14, ratio: 9.3 };
t('clip holding the peak', peakForClip(30, 45, [p]) === p);
t('peak just after the clip (chat lag)', peakForClip(20, 30, [p]) === p);
t('peak long after the clip: none', peakForClip(0, 20, [p]) === null);
t('peak before the clip: none', peakForClip(45, 70, [p]) === null);
t('strongest of two', peakForClip(30, 100, [p, { atMs: 70_000, endMs: 80_000, count: 30, ratio: 20 }])?.ratio === 20);

const signals = { paceRatio: 1, hookCount: 0, questionCount: 0, meanConfidence: 0.9, durationSec: 30, hookOpen: 0, keywordCount: 1 };
const plain = scoreClip(signals);
const lifted = scoreClip({ ...signals, chatPeak: 3 });
const strong = scoreClip({ ...signals, chatPeak: 12 });
t('a chat peak lifts the score', lifted.score > plain.score, `${plain.score} -> ${lifted.score}`);
t('a stronger peak lifts more', strong.score >= lifted.score, `${lifted.score} -> ${strong.score}`);
t('no peak: no chat signal, score unchanged', scoreClip({ ...signals, chatPeak: 0 }).score === plain.score);
t('"chat spiked here" chip', strong.why.includes('chat spiked here'), JSON.stringify(strong.why));

process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
