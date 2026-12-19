import { logger } from '../../../utils/logger';
import type { AlertSourceAdapter, IngestResult, PlatformSource, RawAlert } from '../sources';
import type { SourceStatus } from './common';

/**
 * Starts the host's alert sources when a session's stream goes live and
 * stops them when it ends. One run per live session: an AbortController per
 * connected, switched-on platform, the last status of each, and nothing
 * else. Webhook platforms (Ko-fi) have no adapter: they are "listening"
 * while the stream is live, and their deliveries find the host's live
 * sessions here. In memory, like the alert queue (one instance per studio).
 * Database, adapters and the alert line are passed in, so the check runs it
 * against fakes.
 */

export interface RunnableSource { id: string; platform: PlatformSource }

export interface RunnerDeps {
  /** The host's connected, switched-on sources that are not waiting for a reconnect. */
  sources: (hostId: string) => Promise<RunnableSource[]>;
  adapter: (platform: PlatformSource) => AlertSourceAdapter | null;
  /** Platforms that deliver by webhook (no adapter to run). */
  webhook: (platform: PlatformSource) => boolean;
  ingest: (sessionId: string, platform: PlatformSource, raw: RawAlert) => IngestResult;
  forget: (sessionId: string) => void;
  /** A status changed: tell the studio and Settings. */
  changed: (sessionId: string, hostId: string) => void;
  /** The platform refused the token: the connection must be reconnected. */
  refused: (sourceId: string, note: string) => Promise<void>;
}

interface SourceRun { sourceId: string; ctrl: AbortController; status: SourceStatus }
interface SessionRun { hostId: string; sources: Map<PlatformSource, SourceRun> }

export class AlertSourceRunner {
  private runs = new Map<string, SessionRun>();

  constructor(private deps: RunnerDeps) {}

  isRunning(sessionId: string): boolean { return this.runs.has(sessionId); }

  /** The stream went live (calling it again only picks up changed sources). */
  async start(sessionId: string, hostId: string): Promise<void> {
    if (!this.runs.has(sessionId)) this.runs.set(sessionId, { hostId, sources: new Map() });
    await this.sync(sessionId);
  }

  /** The stream ended: every source stops and repeats are forgotten. */
  stop(sessionId: string): void {
    const run = this.runs.get(sessionId);
    if (!run) return;
    this.runs.delete(sessionId);
    for (const s of run.sources.values()) s.ctrl.abort();
    this.deps.forget(sessionId);
    this.deps.changed(sessionId, run.hostId);
  }

  stopAll(): void { for (const id of [...this.runs.keys()]) this.stop(id); }

  /** A host connected, disconnected or switched a source: live sessions follow. */
  async refreshHost(hostId: string): Promise<void> {
    for (const id of this.liveSessionsOf(hostId)) await this.sync(id);
  }

  liveSessionsOf(hostId: string): string[] {
    return [...this.runs.entries()].filter(([, r]) => r.hostId === hostId).map(([id]) => id);
  }

  sessionIds(): string[] { return [...this.runs.keys()]; }

  statusOf(sessionId: string): Partial<Record<PlatformSource, SourceStatus>> {
    const out: Partial<Record<PlatformSource, SourceStatus>> = {};
    for (const [p, s] of this.runs.get(sessionId)?.sources ?? []) out[p] = s.status;
    return out;
  }

  /** The latest status per platform across the host's live sessions. */
  statusForHost(hostId: string): Partial<Record<PlatformSource, SourceStatus>> {
    return Object.assign({}, ...this.liveSessionsOf(hostId).map((id) => this.statusOf(id))) as Partial<Record<PlatformSource, SourceStatus>>;
  }

  /** A webhook delivery for this host: into every live session of theirs. */
  deliver(hostId: string, platform: PlatformSource, raw: RawAlert): IngestResult[] {
    return this.liveSessionsOf(hostId)
      .filter((id) => this.runs.get(id)?.sources.has(platform))
      .map((id) => this.deps.ingest(id, platform, raw));
  }

  private async sync(sessionId: string): Promise<void> {
    const run = this.runs.get(sessionId);
    if (!run) return;
    const wanted = await this.deps.sources(run.hostId).catch((e: Error) => {
      logger.warn('Alert sources not read', { error: e.message });
      return null;
    });
    if (!wanted || this.runs.get(sessionId) !== run) return;
    const byPlatform = new Map(wanted.map((w) => [w.platform, w]));
    for (const [p, s] of run.sources) {
      if (byPlatform.get(p)?.id === s.sourceId) continue;
      s.ctrl.abort();
      run.sources.delete(p);
    }
    for (const w of wanted) if (!run.sources.has(w.platform)) this.launch(sessionId, run, w);
    this.deps.changed(sessionId, run.hostId);
  }

  private launch(sessionId: string, run: SessionRun, src: RunnableSource): void {
    const ctrl = new AbortController();
    const entry: SourceRun = { sourceId: src.id, ctrl, status: { state: 'connecting' } };
    run.sources.set(src.platform, entry);
    const setStatus = (s: SourceStatus) => {
      entry.status = s;
      if (s.state === 'reconnect') void this.deps.refused(src.id, s.note ?? '').catch(() => undefined);
      if (!ctrl.signal.aborted) this.deps.changed(sessionId, run.hostId);
    };
    if (this.deps.webhook(src.platform)) { entry.status = { state: 'listening' }; return; }
    const adapter = this.deps.adapter(src.platform);
    if (!adapter) { entry.status = { state: 'not-set-up' }; return; }
    void adapter.connect({
      sessionId, accountId: src.id, signal: ctrl.signal, status: setStatus,
      emit: (raw) => { if (!ctrl.signal.aborted) this.deps.ingest(sessionId, src.platform, raw); },
    }).catch((error: Error) => {
      logger.warn('Alert source stopped', { platform: src.platform, error: error.message });
      setStatus({ state: 'error', note: 'This source stopped. It starts again with the next stream.' });
    });
  }
}
