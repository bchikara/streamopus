import mongoose from 'mongoose';
import { ClipOutcome, type IClipOutcome, type MetricValues } from '../../models/PostMetrics';
import { Project } from '../../models/Project';
import { workspaceIdOfDoc } from '../activity';
import { defaultModel, learnWeights, learnedNotes, MIN_OUTCOMES, type LearnedModel, type OutcomeInput } from '../../utils/clipScoreLearn';
import type { ScoreSignals } from '../../utils/clipScoreModel';
import { logger } from '../../utils/logger';

/**
 * One workspace's clip score weights (tracker clip-score-learns), learned
 * from its ClipOutcome rows: the detector's signals at posting next to what
 * the post did (services/social/metrics/outcomes.ts writes them with every
 * results reading). A post counts once it has its week-in numbers, or, until
 * then, once it is at least LATEST_AFTER_DAYS old (its latest totals stand
 * in). Kept in memory for CACHE_MS per process: results arrive at most every
 * hour, and a score a few minutes behind is fine.
 */

type Id = mongoose.Types.ObjectId;

const CACHE_MS = 10 * 60 * 1000;
const LATEST_AFTER_DAYS = 3;
const MAX_ROWS = 2000;
const DAY_MS = 86_400_000;

const cache = new Map<string, { at: number; model: LearnedModel }>();

const pick = (v: MetricValues | undefined): OutcomeInput['values'] | null => {
  if (!v) return null;
  const out: OutcomeInput['values'] = {};
  for (const k of ['views', 'impressions', 'likes', 'comments', 'shares', 'saves', 'avgViewSec'] as const) if (typeof v[k] === 'number') out[k] = v[k];
  return typeof out.views === 'number' || typeof out.impressions === 'number' ? out : null;
};

/** The rows a model is learned from: posts of clips with signals and results old enough to judge. */
export function outcomeInputs(rows: ReadonlyArray<Pick<IClipOutcome, 'platform' | 'signals' | 'at7d' | 'latest' | 'publishedAt'>>, now = Date.now()): OutcomeInput[] {
  const out: OutcomeInput[] = [];
  for (const r of rows) {
    if (!r.signals || typeof r.signals !== 'object') continue;
    const old = now - r.publishedAt.getTime() >= LATEST_AFTER_DAYS * DAY_MS;
    const values = pick(r.at7d) ?? (old ? pick(r.latest) : null);
    if (values) out.push({ platform: r.platform, signals: r.signals as ScoreSignals, values });
  }
  return out;
}

export async function workspaceModel(workspaceId: Id | string | null | undefined): Promise<LearnedModel> {
  if (!workspaceId || !mongoose.Types.ObjectId.isValid(String(workspaceId))) return defaultModel();
  const key = String(workspaceId);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.model;
  const rows = await ClipOutcome.find({ workspaceId: new mongoose.Types.ObjectId(key), signals: { $exists: true } })
    .select('platform signals at7d latest publishedAt').sort({ publishedAt: -1 }).limit(MAX_ROWS)
    .lean<Array<Pick<IClipOutcome, 'platform' | 'signals' | 'at7d' | 'latest' | 'publishedAt'>>>();
  const model = learnWeights(outcomeInputs(rows));
  cache.set(key, { at: Date.now(), model });
  if (model.learned) logger.debug('Clip score weights learned', { workspaceId: key, basis: model.basis });
  return model;
}

/** The model for the workspace a show belongs to (detection runs per take). */
export async function modelForProject(projectId: Id | string | null | undefined): Promise<LearnedModel> {
  if (!projectId) return defaultModel();
  const project = await Project.findById(projectId).select('userId workspaceId').lean<{ userId?: Id; workspaceId?: Id }>();
  return workspaceModel(project ? await workspaceIdOfDoc(project) : null);
}

/** Drops the cached model (a check, or right after outcomes were written in bulk). */
export function forgetWorkspaceModel(workspaceId?: Id | string): void {
  if (workspaceId) cache.delete(String(workspaceId)); else cache.clear();
}

/** What the review says about the score's basis. */
export interface ScoreBasis {
  /** Clips with results the weights came from; 0 while the defaults apply. */
  clips: number;
  learned: boolean;
  /** How many are needed before learning starts. */
  needed: number;
  /** Up to two plain lines on what the results taught it. */
  notes: string[];
}

export const basisOf = (m: LearnedModel): ScoreBasis => ({ clips: m.basis, learned: m.learned, needed: MIN_OUTCOMES, notes: learnedNotes(m) });
