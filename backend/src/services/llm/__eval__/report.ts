import type { EvalItem } from './item';
import type { OutputType } from './judge';
import { ruleScore } from './rules';

/**
 * Turns a run into Markdown the owner can read (every output with its
 * failed rules and judge reasons) and two runs into a before/after page.
 */

export interface RunResult { label: string; at: string; spendRunUsd: number; spendTotalUsd: number; calls: number; stops: Record<string, number>; retries?: Record<string, number>; items: EvalItem[] }

export interface TypeSummary { type: OutputType; n: number; aiOk: number; rules: number; judge: number | null; metrics: Record<string, number> }

const avg = (xs: number[]): number => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : 0);
const TYPES: OutputType[] = ['moments', 'metadata', 'clip-copy', 'show-notes', 'x-thread', 'chapters', 'seo-fix', 'engage-reply'];

export function summarise(items: EvalItem[]): TypeSummary[] {
  return TYPES.filter((type) => items.some((i) => i.type === type)).map((type) => {
    const of = items.filter((i) => i.type === type);
    const judged = of.filter((i) => i.judgeMean !== undefined).map((i) => i.judgeMean as number);
    const keys = [...new Set(of.flatMap((i) => Object.keys(i.metrics ?? {})))];
    const metrics = Object.fromEntries(keys.map((k) => [k, avg(of.map((i) => i.metrics?.[k] ?? 0))]));
    return { type, n: of.length, aiOk: avg(of.map((i) => (i.ok ? 1 : 0))), rules: avg(of.map((i) => ruleScore(i.rules))), judge: judged.length ? avg(judged) : null, metrics };
  });
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const fmtJudge = (x: number | null) => (x === null ? '-' : x.toFixed(2));
const metricLine = (m: Record<string, number>) => Object.entries(m).map(([k, v]) => `${k} ${k.endsWith('Mean') ? v.toFixed(0) : v.toFixed(2)}`).join(', ');

export function summaryTable(s: TypeSummary[]): string {
  return ['| Output | Cases | AI answered | Rule checks passed | Judge (1-5) | Other |', '|---|---|---|---|---|---|',
    ...s.map((x) => `| ${x.type} | ${x.n} | ${pct(x.aiOk)} | ${pct(x.rules)} | ${fmtJudge(x.judge)} | ${metricLine(x.metrics)} |`)].join('\n');
}

export function itemBlock(i: EvalItem): string {
  const failed = i.rules.filter((r) => !r.ok).map((r) => `- FAIL ${r.rule}${r.detail ? ` (${r.detail})` : ''}`);
  const scores = (i.scores ?? []).map((s) => `- ${s.criterion} ${s.score}: ${s.why}`);
  return [
    `#### ${i.id}${i.ok ? '' : ' (AI did not answer; fallback or error)'}`,
    i.note ? `_${i.note}_` : '',
    i.output,
    failed.length ? `Rule checks failed:\n${failed.join('\n')}` : `All ${i.rules.length} rule checks passed.`,
    scores.length ? `Judge (${fmtJudge(i.judgeMean ?? null)}):\n${scores.join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

export function runMarkdown(r: RunResult): string {
  const s = summarise(r.items);
  const stops = Object.entries(r.stops).map(([k, v]) => `${k}: ${v}`).join(', ');
  return [
    `# AI quality eval: ${r.label}`,
    `Run ${r.at}. ${r.calls} model calls, $${r.spendRunUsd.toFixed(4)} this run, $${r.spendTotalUsd.toFixed(4)} in total so far. Stop reasons: ${stops}.${r.retries ? ` Second tries with feedback: ${Object.entries(r.retries).map(([k, v]) => `${k}: ${v}`).join(', ') || 'none'}.` : ''}`,
    summaryTable(s),
    ...TYPES.filter((t) => r.items.some((i) => i.type === t)).map((t) => `## ${t}\n\n${r.items.filter((i) => i.type === t).map(itemBlock).join('\n\n---\n\n')}`),
  ].join('\n\n');
}

function delta(a: number | null, b: number | null, asPct = false): string {
  if (a === null || b === null) return '-';
  const d = b - a;
  return asPct ? `${d >= 0 ? '+' : ''}${Math.round(d * 100)} pts` : `${d >= 0 ? '+' : ''}${d.toFixed(2)}`;
}

/** Mean judge score per criterion across every judged output (voice, truthful, hook...). */
export function criterionMeans(items: EvalItem[]): Record<string, number> {
  const all = items.flatMap((i) => i.scores ?? []);
  const keys = [...new Set(all.map((s) => s.criterion))];
  return Object.fromEntries(keys.map((k) => [k, avg(all.filter((s) => s.criterion === k).map((s) => s.score))]));
}

function criterionTable(before: RunResult, after: RunResult): string {
  const b = criterionMeans(before.items);
  const a = criterionMeans(after.items);
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])];
  return ['| Criterion (all outputs) | Before | After | Change |', '|---|---|---|---|',
    ...keys.map((k) => `| ${k} | ${fmtJudge(b[k] ?? null)} | ${fmtJudge(a[k] ?? null)} | ${delta(b[k] ?? null, a[k] ?? null)} |`)].join('\n');
}

export function compareMarkdown(before: RunResult, after: RunResult, examples = 3): string {
  const sb = summarise(before.items);
  const sa = summarise(after.items);
  const rows = sa.map((a) => {
    const b = sb.find((x) => x.type === a.type);
    if (!b) return `| ${a.type} | - | ${fmtJudge(a.judge)} | | - | ${pct(a.rules)} | | |`;
    return `| ${a.type} | ${fmtJudge(b.judge)} | ${fmtJudge(a.judge)} | ${delta(b.judge, a.judge)} | ${pct(b.rules)} | ${pct(a.rules)} | ${pct(b.aiOk)} -> ${pct(a.aiOk)} | ${metricLine(b.metrics)}${a.metrics && Object.keys(a.metrics).length ? ` -> ${metricLine(a.metrics)}` : ''} |`;
  });
  const sections = sa.map((a) => {
    const picks = after.items.filter((i) => i.type === a.type).slice(0, examples);
    return `## ${a.type}\n\n${picks.map((i) => {
      const old = before.items.find((x) => x.id === i.id);
      return `### ${i.id}\n\n**Before** (judge ${fmtJudge(old?.judgeMean ?? null)}, rules ${old ? pct(ruleScore(old.rules)) : '-'})\n\n${old ? old.output : '(not run)'}\n\n**After** (judge ${fmtJudge(i.judgeMean ?? null)}, rules ${pct(ruleScore(i.rules))})\n\n${i.output}`;
    }).join('\n\n')}`;
  });
  return [
    `# AI quality: ${before.label} vs ${after.label}`,
    `Same cases, same judge (Claude Haiku 5.5) and same rule checks. Judge is 1-5 per criterion (3 = publishable after real edits, 4 = small tweak, 5 = post as is). Spend: ${before.label} $${before.spendRunUsd.toFixed(4)}, ${after.label} $${after.spendRunUsd.toFixed(4)}; $${after.spendTotalUsd.toFixed(4)} in total.`,
    ['| Output | Judge before | Judge after | Change | Rules before | Rules after | AI answered | Other |', '|---|---|---|---|---|---|---|---|', ...rows].join('\n'),
    criterionTable(before, after),
    ...sections,
  ].join('\n\n');
}
