import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { agentUsage, mongoBudget } from '../services/agent/budget';
import { subscribe } from '../services/agent/progress';
import { appRunDeps, getRun, listRuns, RunError, runsHere, startRun, stopRun, type RunDeps } from '../services/agent/runs';

/**
 * Ask Cue runs over REST (services/agent/runs.ts) and their live progress as
 * server-sent events. Behind the person's sign-in; an agent sign-in cannot
 * reach these routes (utils/agentRoutes.ts), so a run cannot start a run.
 */

let deps: RunDeps | null = null;
const runDeps = (): RunDeps => (deps ??= appRunDeps(mongoBudget));
/** Checks only: a fake model and budget. */
export function setRunDepsForChecks(d: RunDeps): void { deps = d; }

function fail(res: Response, e: unknown, what: string): void {
  if (e instanceof RunError) { res.status(e.status).json({ success: false, code: e.code, message: e.message }); return; }
  logger.error(`Ask Cue: ${what} failed`, e as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

const userOf = (req: Request): string => String(req.user?.userId);

export const postRun = async (req: Request, res: Response): Promise<void> => {
  if (req.user?.agentRunId) { res.status(403).json({ success: false, message: 'A task cannot start another task.' }); return; }
  try {
    const { run } = await startRun(userOf(req), req.body, runDeps(), { forwardedFor: req.ip });
    res.status(202).json({ success: true, run });
  } catch (e) { fail(res, e, 'start the task'); }
};

/** GET /api/agent/usage: tasks left this month (and why none), the estimate held per task, the AI pool left. */
export const getUsage = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, usage: await agentUsage(userOf(req)), available: runDeps().available }); } catch (e) { fail(res, e, 'load Ask Cue usage'); }
};

export const getRuns = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, runs: await listRuns(userOf(req), req.query.limit, runDeps().budget) }); } catch (e) { fail(res, e, 'load your tasks'); }
};

export const getRunById = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, run: await getRun(userOf(req), String(req.params.id), runDeps().budget) }); } catch (e) { fail(res, e, 'load the task'); }
};

export const postStop = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, run: await stopRun(userOf(req), String(req.params.id)) }); } catch (e) { fail(res, e, 'stop the task'); }
};

/**
 * GET /api/agent/runs/:id/events: `snapshot` (the run as it is), then each
 * event while the loop runs on this instance, then `end`. A run elsewhere or
 * already over gets the snapshot and `end` (the socket event `agent-run`
 * and GET /runs/:id cover other instances).
 */
export const getRunEvents = async (req: Request, res: Response): Promise<void> => {
  let run;
  try { run = await getRun(userOf(req), String(req.params.id), runDeps().budget); } catch (e) { fail(res, e, 'load the task'); return; }
  res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const send = (event: string, data: unknown): void => { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  send('snapshot', run);
  if (run.status !== 'running' || !runsHere(run.id)) { send('end', { status: run.status }); res.end(); return; }
  const beat = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
  const off = subscribe(run.id, (e) => {
    send(e.type, e);
    if (e.type === 'end') { clearInterval(beat); off(); res.end(); }
  });
  req.on('close', () => { clearInterval(beat); off(); });
};
