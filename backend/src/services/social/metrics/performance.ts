import mongoose from 'mongoose';
import type { ISocialPost } from '../../../models/SocialPost';
import { Clip } from '../../../models/Clip';
import { Project } from '../../../models/Project';
import { PostingSchedule } from '../../../models/PostingSchedule';
import { can, type WorkspaceRole } from '../../../utils/workspaceRoles';
import { currentWorkspace } from '../../workspaceAccess';
import { postView } from '../posts';
import { parseRange } from './insights';
import { loadPosts, publishedDay } from './insightsData';
import { rangeGain, type Snap } from './snapshotMath';
import { ANALYTICS_NAME } from './types';
import { byPlatform, byShow, performanceCsv, topContent, whatWorked, type PerfRow, type Rollup, type WhatWorked } from './performanceMath';
import { publishWorkedSignals } from './learningHook';

/**
 * Content performance over every platform (REST /api/social/performance):
 * each published post or clip with what it did in the range, rollups per
 * platform and per show, the top content, and "what worked". Built from the
 * results the metrics sweep already reads (services/social/metrics/sweep.ts,
 * PostMetricSnapshot); nothing new is fetched from a platform. Workspace
 * scoped: the caller's current workspace (with the team rules applied,
 * services/workspaceAccess.ts); any member may look, the CSV is for editors
 * and up.
 */

type Id = mongoose.Types.ObjectId;
const MAX_ROWS = 500;

interface ClipFacts { lengthSec?: number; hook?: string; topic?: string }

const firstSentence = (text: string | undefined): string | undefined => {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  const m = /^(.+?[.?!])(\s|$)/.exec(t);
  return (m ? m[1] : t).slice(0, 140);
};

async function clipFacts(posts: ISocialPost[]): Promise<Map<string, ClipFacts>> {
  const ids = posts.filter((p) => p.source.kind === 'clip').map((p) => p.source.id);
  if (!ids.length) return new Map();
  const clips = await Clip.find({ _id: { $in: ids } }).select('startSec endSec adjustedStartSec adjustedEndSec transcript moment.label reasons')
    .lean<Array<{ _id: Id; startSec: number; endSec: number; adjustedStartSec?: number; adjustedEndSec?: number; transcript?: string; moment?: { label?: string }; reasons?: string[] }>>();
  return new Map(clips.map((c) => {
    const len = (c.adjustedEndSec ?? c.endSec) - (c.adjustedStartSec ?? c.startSec);
    return [String(c._id), { lengthSec: len > 0 ? Math.round(len) : undefined, hook: firstSentence(c.transcript), topic: c.moment?.label ?? c.reasons?.[0] }];
  }));
}

function localTime(iso: string, timeZone: string): { hour: number; weekday: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date(iso));
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.find((p) => p.type === 'weekday')?.value ?? 'Sun');
    return { hour: hour % 24, weekday: Math.max(0, weekday) };
  } catch {
    const d = new Date(iso);
    return { hour: d.getUTCHours(), weekday: d.getUTCDay() };
  }
}

interface RowCtx { snaps: Map<string, Snap[]>; from: string; to: string; clips: Map<string, ClipFacts>; shows: Map<string, string>; tz: string; userId: string }

function rowOf(p: ISocialPost, c: RowCtx): PerfRow | null {
  const pub = publishedDay(p);
  const g = rangeGain(c.snaps.get(String(p._id)) ?? [], c.from, c.to, pub);
  const inRange = pub >= c.from && pub <= c.to;
  if (!Object.keys(g.values).length && !inRange) return null;
  const facts = p.source.kind === 'clip' ? c.clips.get(String(p.source.id)) ?? {} : {};
  const publishedAt = (p.publishedAt ?? p.createdAt).toISOString();
  const avg = p.metrics?.latest?.avgViewSec;
  return {
    id: String(p._id), platform: p.platform, title: postView(p, c.userId).title, url: p.url, publishedAt, kind: p.source.kind,
    show: c.shows.get(String(p.projectId)) ?? 'Show removed', showId: p.projectId ? String(p.projectId) : undefined, accountName: p.accountName,
    ...facts, values: g.values, partial: g.partial,
    retention: typeof avg === 'number' && facts.lengthSec ? Math.min(1, Math.round((avg / facts.lengthSec) * 100) / 100) : undefined,
    ...localTime(publishedAt, c.tz),
  };
}

export interface PerformanceView {
  range: { from: string; to: string };
  timeZone: string;
  role: WorkspaceRole;
  canExport: boolean;
  rows: PerfRow[];
  platforms: Rollup[];
  shows: Rollup[];
  top: PerfRow[];
  worked: WhatWorked;
  lastReadAt: string | null;
}

async function rowsFor(userId: string, q: { from?: unknown; to?: unknown }) {
  const { ws, role } = await currentWorkspace(userId);
  const range = parseRange(q);
  const { posts, snaps } = await loadPosts(ws._id, {}, range.to);
  const projectIds = [...new Set(posts.map((p) => String(p.projectId)).filter((x) => mongoose.Types.ObjectId.isValid(x)))];
  const [clips, projects, sched] = await Promise.all([
    clipFacts(posts),
    Project.find({ _id: { $in: projectIds } }).select('name').lean<Array<{ _id: Id; name: string }>>(),
    PostingSchedule.findOne({ workspaceId: ws._id }).select('timeZone').lean<{ timeZone?: string }>(),
  ]);
  const tz = sched?.timeZone || 'UTC';
  const ctx: RowCtx = { snaps, from: range.from, to: range.to, clips, shows: new Map(projects.map((x) => [String(x._id), x.name])), tz, userId };
  const rows = posts.map((p) => rowOf(p, ctx)).filter((r): r is PerfRow => r !== null).slice(0, MAX_ROWS);
  const last = posts.map((p) => p.metrics?.lastAt?.getTime() ?? 0).reduce((a, b) => Math.max(a, b), 0);
  return { ws, role, range, rows, tz, lastReadAt: last ? new Date(last).toISOString() : null };
}

export async function contentPerformance(userId: string, q: { from?: unknown; to?: unknown }): Promise<PerformanceView> {
  const { ws, role, range, rows, tz, lastReadAt } = await rowsFor(userId, q);
  const worked = whatWorked(rows);
  if (worked.signals.length) publishWorkedSignals(String(ws._id), worked.signals);
  return {
    range, timeZone: tz, role, canExport: can(role, 'edit'), rows,
    platforms: byPlatform(rows, ANALYTICS_NAME), shows: byShow(rows), top: topContent(rows), worked, lastReadAt,
  };
}

export class PerformanceRefusal extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** The CSV of the same rows: editors and up (viewers read the page). */
export async function contentPerformanceCsv(userId: string, q: { from?: unknown; to?: unknown }): Promise<{ csv: string; name: string }> {
  const { role, range, rows } = await rowsFor(userId, q);
  if (!can(role, 'edit')) throw new PerformanceRefusal(403, 'Viewers can look at results but not download them. Ask an admin for Editor access.');
  return { csv: performanceCsv(rows), name: `cue-performance-${range.from}-to-${range.to}.csv` };
}
