/**
 * The AI quality eval: runs the app's own AI writing functions (moment
 * scoring, titles and per-platform copy, clip posts, show notes, X thread,
 * chapter titles, SEO "Fix it", Engager replies) on fixed cases, checks each
 * output against hard rules and has Claude Haiku grade it on a rubric, then
 * writes Markdown to reports/ai-quality/.
 *
 * It calls the real Messages API and costs money, so it refuses to run
 * without --spend-ok. Every call is priced and logged with a running total
 * (reports/ai-quality/spend.log); past --limit (default DEFAULT_LIMIT_USD, across runs)
 * every further call is refused.
 *
 *   run (from backend/):
 *     ANTHROPIC_API_KEY=... npx tsx src/services/llm/__eval__/run.ts --spend-ok --label=before [--only=metadata,moments] [--reps=3]
 *     ... run.ts --spend-ok --label=before-rejudge --rejudge=before        (judge saved outputs again: judge noise)
 *     ... --no-examples   (write without the creators' past posts, pastPosts.ts)
 *     npx tsx src/services/llm/__eval__/run.ts --compare=before,after      (no calls, no key)
 *
 * The key is read from this process's environment only (not config/env.ts,
 * which needs the whole server's settings), so it is never written to a file.
 * Never run it inside the app stack or e2e.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createLlmClient, type LlmClient } from '../client';
import { fetchTransport } from '../transport';
import { COMMENTS, SEO_CASES } from './cases';
import type { EvalItem } from './item';
import { judge, meanScore } from './judge';
import { compareMarkdown, runMarkdown, summarise, summaryTable, type RunResult } from './report';
import { chapterItems, engageItems, momentItems, seoItems } from './reviewTasks';
import { SpendLedger } from './spend';
import { TAKES } from './transcripts';
import { clipCopyItems, metadataItems, showNotesItems, xThreadItems } from './writingTasks';
import { logger } from '../../../utils/logger';
import { evalPastPosts } from './pastPosts';

/** The spend stop across all runs (spend.log's running total), raised once per round of work. */
const DEFAULT_LIMIT_USD = 5.6;

const OUT = path.resolve(__dirname, '../../../../../reports/ai-quality');
const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const has = (name: string): boolean => process.argv.includes(`--${name}`);

type Task = (llm: LlmClient) => Promise<EvalItem[]>;

const TASKS: Record<string, Task> = {
  moments: (llm) => momentItems(llm, TAKES),
  metadata: (llm) => metadataItems(llm, TAKES),
  'clip-copy': (llm) => clipCopyItems(llm, TAKES),
  'show-notes': (llm) => showNotesItems(llm, TAKES),
  'x-thread': (llm) => xThreadItems(llm, TAKES),
  chapters: (llm) => chapterItems(llm, TAKES),
  'seo-fix': (llm) => seoItems(llm, SEO_CASES, TAKES),
  'engage-reply': (llm) => engageItems(llm, COMMENTS, TAKES),
};

async function judgeAll(llm: LlmClient, items: EvalItem[]): Promise<void> {
  await Promise.all(items.map(async (i) => {
    if (i.type === 'moments' || !i.output || i.output.startsWith('(no output')) return;
    try {
      i.scores = await judge(llm, { type: i.type, creator: i.creator, context: i.context, source: i.source, output: i.output });
      i.judgeMean = meanScore(i.scores);
    } catch (e) {
      logger.warn('Judge failed', { id: i.id, error: (e as Error).message });
    }
  }));
}

function compare(): void {
  const [a, b] = (arg('compare') ?? '').split(',');
  const read = (label: string): RunResult => JSON.parse(fs.readFileSync(path.join(OUT, label, 'results.json'), 'utf8')) as RunResult;
  const file = path.join(OUT, `${a}-vs-${b}.md`);
  fs.writeFileSync(file, compareMarkdown(read(a), read(b)));
  logger.info('Wrote the comparison', { file });
}

/** Same outputs, judged again: how much the judge alone moves a score (its noise floor). */
async function rejudge(llm: LlmClient, from: string): Promise<EvalItem[]> {
  const saved = JSON.parse(fs.readFileSync(path.join(OUT, from, 'results.json'), 'utf8')) as RunResult;
  const items = saved.items.map((i) => ({ ...i, scores: undefined, judgeMean: undefined }));
  await judgeAll(llm, items);
  return items;
}

async function run(): Promise<void> {
  const key = process.env.ANTHROPIC_API_KEY ?? '';
  if (!key) throw new Error('Set ANTHROPIC_API_KEY in this process environment.');
  const label = arg('label') ?? 'run';
  const only = arg('only')?.split(',') ?? Object.keys(TASKS);
  fs.mkdirSync(path.join(OUT, label), { recursive: true });
  const ledger = new SpendLedger(path.join(OUT, 'spend.log'), Number(arg('limit') ?? DEFAULT_LIMIT_USD), label);
  const startTotal = ledger.total;
  if (ledger.exhausted) throw new Error(`Budget already used: $${ledger.total.toFixed(4)}.`);
  const transport = ledger.watch(fetchTransport(key));
  const llm = createLlmClient({ apiKey: key, transport, meter: ledger.meter, cap: ledger.cap, examples: has('no-examples') ? undefined : evalPastPosts });
  const items: EvalItem[] = arg('rejudge') ? await rejudge(llm, arg('rejudge') as string) : [];
  const reps = Math.max(1, Number(arg('reps') ?? 1));
  for (const name of arg('rejudge') ? [] : only) {
    for (let r = 1; r <= reps; r++) {
      if (ledger.exhausted) { logger.warn('Budget reached; stopping', { at: name }); break; }
      const made = (await TASKS[name](llm)).map((i) => (reps > 1 ? { ...i, id: `${i.id}#${r}` } : i));
      await judgeAll(llm, made);
      items.push(...made);
      logger.info('Done', { task: name, rep: r, spentTotal: ledger.total.toFixed(4) });
    }
  }
  const result: RunResult = {
    label, at: new Date().toISOString(), spendRunUsd: ledger.total - startTotal, spendTotalUsd: ledger.total, calls: ledger.calls, stops: Object.fromEntries(ledger.stops), retries: Object.fromEntries(ledger.retries), items,
  };
  fs.writeFileSync(path.join(OUT, label, 'results.json'), JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(OUT, label, 'outputs.md'), runMarkdown(result));
  process.stdout.write(`${summaryTable(summarise(items))}\n\nRun $${result.spendRunUsd.toFixed(4)}, total $${ledger.total.toFixed(4)}. Stops: ${JSON.stringify(result.stops)}. Retries: ${JSON.stringify(result.retries)}\n`);
}

async function main(): Promise<void> {
  if (arg('compare')) return compare();
  if (!has('spend-ok')) {
    process.stderr.write('This eval calls the paid Anthropic API. Re-run with --spend-ok to confirm (spend is capped by --limit, default $${DEFAULT_LIMIT_USD.toFixed(2)}).\n');
    process.exit(2);
  }
  await run();
}

main().catch((e: unknown) => { logger.error('AI quality eval failed', e as Error); process.exit(1); });
