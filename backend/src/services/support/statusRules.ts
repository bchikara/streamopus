/**
 * The public status page's view of /health/ready (controllers/statusController.ts).
 * Pure. Turns internal readings into five things a creator recognises, each
 * operational, degraded or outage, and never shows hosts, queue names, counts
 * or error text. Statuspage / Instatus pattern: one overall line, then
 * components, with the team's notice on top when there is one.
 */

export type ComponentState = 'operational' | 'degraded' | 'outage';
/** A part this Cue has not turned on yet (utils/comingSoon.ts): shown as Coming soon, never Working, and left out of the overall line. */
export type ShownState = ComponentState | 'coming-soon';

export interface HealthLike {
  hard: Record<string, string>;
  soft: Record<string, string>;
  queues: Record<string, { state: string }>;
}

interface ComponentSpec { id: string; label: string; core: string[]; extra: string[]; queues: string[] }

export const STATUS_COMPONENTS: readonly ComponentSpec[] = [
  { id: 'app', label: 'Website, sign-in and saving', core: ['mongodb', 'redis'], extra: [], queues: [] },
  { id: 'recording', label: 'Recording and uploads', core: ['storage'], extra: [], queues: ['take-assembly', 'recording-processing', 'media-prepare', 'program-recording'] },
  { id: 'live', label: 'Live studio and streaming', core: ['livekit'], extra: [], queues: [] },
  { id: 'processing', label: 'Transcripts, edits and clips', core: [], extra: ['transcription'], queues: ['transcription', 'audio-extraction', 'edit-export', 'clip-render', 'clip-detection'] },
  { id: 'publishing', label: 'Publishing', core: [], extra: [], queues: ['social-publish', 'podcast'] },
];

const RANK: Record<ComponentState, number> = { operational: 0, degraded: 1, outage: 2 };
export const worst = (a: ComponentState, b: ComponentState): ComponentState => (RANK[b] > RANK[a] ? b : a);

function depState(h: HealthLike, name: string): string | undefined {
  return h.hard[name] ?? h.soft[name];
}

export function componentState(spec: ComponentSpec, h: HealthLike): ComponentState {
  let s: ComponentState = 'operational';
  for (const d of spec.core) if (depState(h, d) === 'error') s = worst(s, 'outage');
  for (const d of spec.extra) if (depState(h, d) === 'error') s = worst(s, 'degraded');
  for (const q of spec.queues) {
    const st = h.queues[q]?.state;
    if (st === 'backlog' || st === 'failing') s = worst(s, 'degraded');
  }
  return s;
}

export interface PublicNotice { level: 'maintenance' | 'degraded' | 'outage'; body: string; startedAt: string; resolvedAt: string | null }

export interface PublicStatus {
  overall: ComponentState;
  components: Array<{ id: string; label: string; state: ShownState }>;
  notice: PublicNotice | null;
  history: PublicNotice[];
  checkedAt: string;
}

/**
 * A notice raises the overall line to its level; maintenance counts as degraded. Health readings never lower it.
 * `soon`: ids of parts this Cue has not turned on (publishing with no platform set up), shown as Coming soon.
 */
export function publicStatus(h: HealthLike | null, notice: PublicNotice | null, history: PublicNotice[], now: Date, soon: ReadonlySet<string> = new Set()): PublicStatus {
  const components = STATUS_COMPONENTS.map((c) => ({ id: c.id, label: c.label, state: soon.has(c.id) ? 'coming-soon' as const : h ? componentState(c, h) : 'operational' as ComponentState }));
  let overall = components.reduce<ComponentState>((acc, c) => (c.state === 'coming-soon' ? acc : worst(acc, c.state)), 'operational');
  if (notice) overall = worst(overall, notice.level === 'outage' ? 'outage' : 'degraded');
  return { overall, components, notice, history, checkedAt: now.toISOString() };
}

export function parseNotice(raw: unknown): { level?: PublicNotice['level']; body?: string; error?: string } {
  if (typeof raw !== 'object' || raw === null) return { error: 'Write the notice first' };
  const b = raw as Record<string, unknown>;
  const level = (['maintenance', 'degraded', 'outage'] as const).find((l) => l === b.level);
  if (!level) return { error: 'Pick maintenance, degraded or outage' };
  const body = typeof b.body === 'string' ? b.body.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  if (!body) return { error: 'Write the notice first' };
  if (body.length > 500) return { error: 'Keep the notice under 500 characters' };
  return { level, body };
}
