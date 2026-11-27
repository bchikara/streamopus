import mongoose from 'mongoose';
import Setup, { defaultFormat } from '../models/Setup';
import { open } from '../utils/secretBox';

/**
 * The host's saved setups, read for a session's Go-live panel (owner decision
 * 2026-11-24: producers go live with the host's setups while the host is in
 * the studio). The list carries names and platforms only; stream keys are
 * opened on the server when the stream starts and never reach a producer's
 * browser.
 */

export type Canvas = 'landscape' | 'portrait' | 'square';

export interface HostSetupSummary {
  id: string;
  name: string;
  isDefault: boolean;
  destinations: Array<{ platform: string; label: string | null; format: Canvas }>;
}

/** `quality` is the setup's 720p/1080p choice; it sets the landscape canvas size (utils/egressEncoding.ts). */
export interface CanvasGroup { format: Canvas; destinations: Array<{ url: string; streamKey: string }>; quality?: '720p' | '1080p' }

export async function listHostSetups(hostId: string): Promise<HostSetupSummary[]> {
  const setups = await Setup.find({ userId: hostId }).sort({ isDefault: -1, lastUsedAt: -1, createdAt: -1 });
  return setups.map((s) => ({
    id: String(s._id),
    name: s.name,
    isDefault: Boolean(s.isDefault),
    destinations: s.destinations.map((d) => ({ platform: d.platform, label: d.label ?? null, format: d.format ?? defaultFormat(d.platform) })),
  }));
}

/** One of the host's setups as push targets grouped by canvas (each canvas is its own egress), or null when it is not theirs or empty. */
export async function hostSetupGroups(hostId: string, setupId: string): Promise<CanvasGroup[] | null> {
  if (!mongoose.Types.ObjectId.isValid(setupId)) return null;
  const setup = await Setup.findOne({ _id: setupId, userId: hostId });
  if (!setup || setup.destinations.length === 0) return null;
  setup.lastUsedAt = new Date();
  await setup.save();
  const groups = new Map<Canvas, CanvasGroup>();
  for (const d of setup.destinations) {
    const format = d.format ?? defaultFormat(d.platform);
    const g = groups.get(format) ?? { format, destinations: [], quality: setup.quality };
    g.destinations.push({ url: d.rtmpUrl, streamKey: open(d.keyCipher) });
    groups.set(format, g);
  }
  return Array.from(groups.values());
}
