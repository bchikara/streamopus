import mongoose from 'mongoose';
import Setup, { defaultFormat } from '../models/Setup';
import { open } from '../utils/secretBox';
import { deliveryExtra, prepareSetupDestinations } from './social/liveSession';
import { streamTargets } from '../utils/streamUrl';
import type { LiveDeps } from './social/liveConnect';
import { refKey, type HandleExtra } from './liveTargets';
import { encodingForGroup, planLimitsFor, type Member } from './streamEncoding';
import type { SharedEncoding } from '../utils/streamPresets';

/**
 * The host's saved setups, read for a session's Go-live panel (owner decision
 * 2026-11-24: producers go live with the host's setups while the host is in
 * the studio). The list carries names and platforms only; stream keys are
 * opened on the server when the stream starts and never reach a producer's
 * browser. Signed-in destinations (stream-oauth-connect) get their address
 * and key from the platform at that moment (services/social/liveSession.ts).
 */

export type Canvas = 'landscape' | 'portrait' | 'square';

export interface HostSetupSummary {
  id: string;
  name: string;
  isDefault: boolean;
  /** How many scenes: going live with a setup that has some makes them the session's. */
  scenes: number;
  destinations: Array<{ platform: string; label: string | null; format: Canvas; signedIn: boolean }>;
}

/**
 * `quality` is the setup's 720p/1080p choice; it sets the landscape canvas size (utils/egressEncoding.ts).
 * `refs` names each destination (services/liveTargets.ts refKey), in order, so the egress remembers them.
 */
export interface CanvasGroup {
  format: Canvas; destinations: Array<{ url: string; streamKey: string }>; refs: string[]; quality?: '720p' | '1080p';
  /** The shared encoder settings from the destinations' presets (utils/streamPresets.ts); absent: the canvas default. */
  encoding?: SharedEncoding;
  /** Per destination, in order: its delay and backup server (services/streamDelivery.ts). */
  extras?: HandleExtra[];
}

export async function listHostSetups(hostId: string): Promise<HostSetupSummary[]> {
  const setups = await Setup.find({ userId: hostId }).sort({ isDefault: -1, lastUsedAt: -1, createdAt: -1 });
  return setups.map((s) => ({
    id: String(s._id),
    name: s.name,
    isDefault: Boolean(s.isDefault),
    scenes: Array.isArray(s.scenes) ? s.scenes.length : 0,
    destinations: s.destinations.map((d) => ({ platform: d.platform, label: d.label ?? null, format: d.format ?? defaultFormat(d.platform), signedIn: Boolean(d.accountId) })),
  }));
}

export interface GoLiveWith { sessionId: string; userId: string; title: string }
export interface SetupGroups { groups: CanvasGroup[]; problems: string[] }

/**
 * One of the host's setups as push targets grouped by canvas (each canvas is
 * its own egress), or null when it is not theirs or empty. A signed-in
 * destination that cannot go live is left out and its reason listed.
 */
export async function hostSetupGroups(hostId: string, setupId: string, live: GoLiveWith, deps?: LiveDeps): Promise<SetupGroups | null> {
  if (!mongoose.Types.ObjectId.isValid(setupId)) return null;
  const setup = await Setup.findOne({ _id: setupId, userId: hostId });
  if (!setup || setup.destinations.length === 0) return null;
  setup.lastUsedAt = new Date();
  await setup.save();
  const prepared = await prepareSetupDestinations(setup, live.sessionId, live.userId, live.title, deps);
  const groups = new Map<Canvas, CanvasGroup>();
  const members = new Map<Canvas, Member[]>();
  const problems: string[] = [];
  for (const d of setup.destinations) {
    let target: { url: string; streamKey: string };
    let backupServer: string | undefined;
    const destinationId = String((d as typeof d & { _id: unknown })._id);
    if (d.accountId) {
      const r = prepared.get(destinationId);
      if (!r || !r.ok) { problems.push(r && !r.ok ? r.message : 'A signed-in destination could not be set up.'); continue; }
      target = { url: r.url, streamKey: r.streamKey };
      backupServer = r.backupServer;
    } else {
      target = { url: d.rtmpUrl, streamKey: open(d.keyCipher) };
    }
    const format = d.format ?? defaultFormat(d.platform);
    const g = groups.get(format) ?? { format, destinations: [], refs: [], extras: [], quality: setup.quality };
    g.destinations.push(target);
    g.extras?.push(deliveryExtra(d, streamTargets([target])?.[0] ?? '', backupServer));
    g.refs.push(refKey({ setupId: String(setup._id), destinationId }));
    groups.set(format, g);
    members.set(format, [...(members.get(format) ?? []), { platform: d.platform, preset: d.preset }]);
  }
  const plan = await planLimitsFor(hostId);
  for (const g of groups.values()) g.encoding = encodingForGroup(g.format, members.get(g.format) ?? [], setup.quality, plan);
  return { groups: Array.from(groups.values()), problems };
}
