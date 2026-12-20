/**
 * The Ask Cue eval harness from the command line (agent-evals). Starts its
 * own app on 127.0.0.1, a throwaway Redis and a throwaway Mongo database
 * (CHECK_MONGO_URI), runs the tasks and prints pass/fail per trial, pass^k
 * per task, steps and estimated cost.
 *
 *   npx tsx src/services/agent/__eval__/run.ts                       scripted agents (free, the default)
 *   npx tsx src/services/agent/__eval__/run.ts --mode=fixture        replay recorded answers (free)
 *   npx tsx src/services/agent/__eval__/run.ts --mode=record --only=job-one-clip   record the scripted agent's answers as fixtures
 *   AGENT_EVAL_REAL=true npx tsx src/services/agent/__eval__/run.ts --mode=real --trials=3 --spend-ok
 *                                                                    the real model (spends money; refused without both)
 *
 * The real model is never used by checks, CI or the app stack; it needs
 * ANTHROPIC_API_KEY, AGENT_EVAL_REAL=true and --spend-ok together.
 */
import { check, finish, throwawayRedis } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { checkEnv, reservePort, startApp } from '../__checks__/agentHarness';
import type { EvalMode, SuiteOptions } from './suite';
import type { AgentModel } from '../types';

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

async function realModel(mode: EvalMode): Promise<AgentModel | undefined> {
  if (mode !== 'real' && !(mode === 'record' && flag('real'))) return undefined;
  const { env } = await import('../../../config/env');
  if (!env.AGENT_EVAL_REAL || !flag('spend-ok') || !env.ANTHROPIC_API_KEY) {
    process.stdout.write('Refused: the real model needs AGENT_EVAL_REAL=true, ANTHROPIC_API_KEY and --spend-ok.\n');
    process.exit(2);
  }
  const { transportModel } = await import('../model');
  const { fetchTransport } = await import('../../llm/transport');
  return transportModel({ apiKey: env.ANTHROPIC_API_KEY, transport: fetchTransport(env.ANTHROPIC_API_KEY) });
}

async function main(): Promise<void> {
  const mode = (arg('mode') ?? 'fake') as EvalMode;
  const key = process.env.ANTHROPIC_API_KEY ?? '';
  checkEnv('cue-agent-eval');
  // Only a real run keeps the key; every other mode runs with none (no Anthropic call is possible).
  if (mode === 'real' || (mode === 'record' && flag('real'))) process.env.ANTHROPIC_API_KEY = key;
  process.env.USAGE_ENFORCE = 'true';
  const port = await reservePort();
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb('agent-eval');
  const social = await import('../../../queues/socialPublishQueue');
  const app = await startApp(port);
  try {
    const { runSuite } = await import('./suite');
    const o: SuiteOptions = { mode, trials: Number(arg('trials') ?? 1), only: arg('only')?.split(',').filter(Boolean), realModel: await realModel(mode) };
    const { results, passK } = await runSuite(o);
    for (const r of results) process.stdout.write(`${r.pass ? 'pass' : 'FAIL'} ${r.task} #${r.trial} turns=${r.turns} tools=${r.toolCalls} cost=$${r.costUsd.toFixed(4)}${r.why ? ` (${r.why})` : ''}\n`);
    const passed = Object.values(passK).filter(Boolean).length;
    process.stdout.write(`pass^${o.trials}: ${passed}/${Object.keys(passK).length} tasks; total estimated cost $${results.reduce((a, r) => a + r.costUsd, 0).toFixed(4)}\n`);
    for (const [task, ok] of Object.entries(passK)) check(ok, `pass^k ${task}`);
  } catch (e) {
    check(false, 'crashed', (e as Error).stack);
  } finally {
    app.server.close();
    await social.socialPublishQueue.obliterate({ force: true }).catch(() => undefined);
    await social.socialPublishQueue.close().catch(() => undefined);
    await closeCheckDb();
    redis.kill();
  }
  finish();
}

void main();
