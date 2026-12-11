// The clip score that learns from real results (tracker clip-score-learns).
//
//   run (from backend/):  npx tsx src/utils/__checks__/clip-score-learn.check.ts
//
// Synthetic results with a known cause: in this workspace, clips that open
// with a hook and have back-and-forth do well, clips full of questions do
// worse, and ASR clarity has nothing to do with it. The learned weights must
// move that way (up, up, down, about the same), the learned score must rank real results
// better than the defaults, fewer than MIN_OUTCOMES clips must leave the
// defaults alone, and the shown scores must spread out (not 80-99 for all).

import assert from 'node:assert/strict';
import { defaultModel, learnWeights, learnedNotes, MIN_OUTCOMES, performance, spearmanRho, type OutcomeInput } from '../clipScoreLearn';
import { DEFAULT_WEIGHTS, scoreClip, type ScoreSignals } from '../clipScoreModel';
import { outcomeInputs } from '../../services/clipScore/workspaceModel';
import { rng } from '../../services/__checks__/fixtures/aiQualityTakes';
import { spread } from '../../services/__checks__/fixtures/clipMetrics';

let passed = 0;
let failed = 0;
function check(name: string, fn: () => void): void {
  try { fn(); passed++; } catch (e) { failed++; process.stderr.write(`FAIL ${name}\n${(e as Error).message}\n`); }
}

const rand = rng(99);
interface Sample { signals: ScoreSignals; truth: number }
function sample(): Sample {
  const signals: ScoreSignals = {
    hookOpen: [0, 0.4, 0.6, 0.8, 1][Math.floor(rand() * 5)],
    hookCount: Math.floor(rand() * 3),
    paceRatio: 0.8 + rand() * 0.6,
    keywordCount: Math.floor(rand() * 5),
    durationSec: 14 + rand() * 46,
    speakers: 2,
    speakerTurns: Math.floor(rand() * 5),
    questionCount: Math.floor(rand() * 3),
    meanConfidence: 0.8 + rand() * 0.18,
  };
  const truth = 2.2 * (signals.hookOpen ?? 0) + 1.2 * Math.min(1, (signals.speakerTurns ?? 0) / 3) - 1.2 * Math.min(1, (signals.questionCount ?? 0) / 2) + rand() * 0.6;
  return { signals, truth };
}

function outcomes(n: number): Array<OutcomeInput & { truth: number }> {
  return Array.from({ length: n }, (_, i) => {
    const s = sample();
    const views = Math.round(200 * Math.exp(2.2 * s.truth));
    const platform = i % 2 ? 'tiktok' : 'youtube';
    return { platform, signals: s.signals, truth: s.truth, values: { views, likes: Math.round(views * 0.05), shares: Math.round(views * 0.005), avgViewSec: (s.signals.durationSec ?? 30) * Math.max(0.2, Math.min(0.95, 0.35 + s.truth / 4)) } };
  });
}

const rows = outcomes(48);
const model = learnWeights(rows);
const w = model.weights;
process.stdout.write(`learned from ${model.basis}: ${Object.entries(w).map(([k, v]) => `${k} ${DEFAULT_WEIGHTS[k as keyof typeof w]}->${v}`).join(', ')}\n`);
process.stdout.write(`notes: ${learnedNotes(model).join(' / ')}\n`);

check('learning starts at MIN_OUTCOMES clips with results', () => {
  assert.equal(model.learned, true);
  assert.equal(model.basis, 48);
  const few = learnWeights(rows.slice(0, MIN_OUTCOMES - 1));
  assert.equal(few.learned, false);
  assert.deepEqual(few.weights, DEFAULT_WEIGHTS);
  assert.deepEqual(defaultModel().weights, DEFAULT_WEIGHTS);
});
check('weights move the way the results point', () => {
  assert.ok(w.hook > DEFAULT_WEIGHTS.hook * 1.3, `hook ${w.hook}`);
  assert.ok(w.exchange > DEFAULT_WEIGHTS.exchange * 1.15, `exchange ${w.exchange}`);
  assert.ok(w.questions < DEFAULT_WEIGHTS.questions * 0.8, `questions ${w.questions}`);
  assert.ok(Math.abs(w.clarity - DEFAULT_WEIGHTS.clarity) < DEFAULT_WEIGHTS.clarity * 0.8, `clarity ${w.clarity}`);
  assert.equal(w.ai, DEFAULT_WEIGHTS.ai);
});
check('more evidence moves the weights further (shrinkage)', () => {
  const small = learnWeights(rows.slice(0, 12)).weights;
  assert.ok(Math.abs(w.hook - DEFAULT_WEIGHTS.hook) > Math.abs(small.hook - DEFAULT_WEIGHTS.hook) * 0.9);
});
check('the learned score ranks new clips better than the defaults', () => {
  const fresh = Array.from({ length: 200 }, sample);
  const truth = fresh.map((s) => s.truth);
  const rhoDefault = spearmanRho(fresh.map((s) => scoreClip(s.signals).score + 1e-6 * Math.random()), truth) ?? 0;
  const rhoLearned = spearmanRho(fresh.map((s) => scoreClip(s.signals, w).score + 1e-6 * Math.random()), truth) ?? 0;
  process.stdout.write(`rank agreement with real results (Spearman): defaults ${rhoDefault.toFixed(2)} -> learned ${rhoLearned.toFixed(2)}\n`);
  assert.ok(rhoLearned > rhoDefault + 0.1, `${rhoDefault} vs ${rhoLearned}`);
});
check('scores spread out (not a block of 80-99)', () => {
  const fresh = Array.from({ length: 200 }, sample);
  const s = spread(fresh.map((x) => scoreClip(x.signals, w).score));
  process.stdout.write(`shown scores: sd ${s.sd.toFixed(1)}, range ${s.min}-${s.max}, ${(s.share80to99 * 100).toFixed(0)}% in 80-99\n`);
  assert.ok(s.sd >= 12, `sd ${s.sd}`);
  assert.ok(s.share80to99 <= 0.35, `${s.share80to99}`);
  assert.ok(s.max - s.min >= 50);
});
check('performance is judged within a platform', () => {
  const p = performance([
    { platform: 'linkedin', signals: {}, values: { impressions: 100 } },
    { platform: 'linkedin', signals: {}, values: { impressions: 900 } },
    { platform: 'linkedin', signals: {}, values: { impressions: 500 } },
    { platform: 'tiktok', signals: {}, values: { views: 99999 } },
  ]);
  assert.equal(p[3], null);
  assert.ok((p[1] as number) > (p[2] as number) && (p[2] as number) > (p[0] as number));
});
check('posts count once a week old, or 3 days with their latest numbers', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const day = 86_400_000;
  const got = outcomeInputs([
    { platform: 'youtube', signals: { hookOpen: 1 }, latest: { views: 10 }, publishedAt: new Date(now - day) },
    { platform: 'youtube', signals: { hookOpen: 1 }, latest: { views: 10 }, publishedAt: new Date(now - 4 * day) },
    { platform: 'youtube', signals: { hookOpen: 1 }, latest: { views: 10 }, at7d: { views: 7 }, publishedAt: new Date(now - 9 * day) },
    { platform: 'youtube', latest: { views: 10 }, publishedAt: new Date(now - 9 * day) },
  ], now);
  assert.equal(got.length, 2);
  assert.equal(got[1].values.views, 7);
});
check('why chips name what lifted the score, and the host mark first', () => {
  const s = scoreClip({ hookOpen: 1, hookCount: 2, speakers: 2, speakerTurns: 4, durationSec: 30, markBoost: 25 });
  assert.equal(s.why[0], 'marked by host');
  assert.ok(s.why.includes('strong opening') && s.why.includes('back-and-forth'), JSON.stringify(s.why));
  assert.ok(scoreClip({ hookOpen: 0, paceRatio: 0.8, durationSec: 58 }).why.length <= 1);
});

process.stdout.write(`clip-score-learn: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
