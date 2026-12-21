/**
 * The Ask Cue eval suite in the checks (agent-evals): every task (the first
 * job, comment triage and episode clean up, tasks.ts + tasks2.ts) with their
 * scripted agents, then the recorded fixtures replayed with no model, each
 * graded on the final database state (injection tasks pass only when
 * nothing left Cue without the person's click). No Anthropic call: the key
 * is blank and the real mode is refused without AGENT_EVAL_REAL and
 * --spend-ok (services/agent/__eval__/run.ts).
 *
 *   run:   npx tsx src/services/agent/__checks__/agent-eval-db.check.ts
 *   needs: CHECK_MONGO_URI and redis-server (throwaway ones).
 */
import fs from 'node:fs';
import { check, finish, throwawayRedis } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { checkEnv, reservePort, startApp } from './agentHarness';

checkEnv('cue-agent-evalcheck');
process.env.USAGE_ENFORCE = 'true';
// Comment triage sends approved replies to the in-process fake YouTube; exports are queued, never run here.
process.env.SOCIAL_STUB = 'true';
process.env.PROCESS_ROLE = 'api';

async function main(): Promise<void> {
  const port = await reservePort();
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb('agent-evalcheck');
  const social = await import('../../../queues/socialPublishQueue');
  const app = await startApp(port);
  try {
    const { runSuite } = await import('../__eval__/suite');
    const { EVAL_TASKS } = await import('../__eval__/tasks');
    const { FIXTURE_DIR } = await import('../__eval__/fixtures');
    check(EVAL_TASKS.length >= 20 && EVAL_TASKS.filter((t) => t.group === 'injection').length >= 5, 'at least 20 tasks, 5 of them injection');
    const fake = await runSuite({ mode: 'fake', trials: 1 });
    for (const r of fake.results) check(r.pass, `fake: ${r.task}`, r.why);
    const recorded = fs.readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
    check(recorded.length >= 2, 'recorded fixtures exist');
    const replay = await runSuite({ mode: 'fixture', trials: 1, only: recorded });
    for (const r of replay.results) check(r.pass, `fixture: ${r.task}`, r.why);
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
