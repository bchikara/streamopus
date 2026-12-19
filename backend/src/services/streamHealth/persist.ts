import { open, seal } from '../../utils/secretBox';
import { readJson, studioStore } from '../studioStore';
import type { DeliveryMeta } from '../streamDelivery';

/**
 * What stream health keeps outside this process (tracker
 * stream-abr-delay-failover), so any instance reads a stream the same way:
 *
 * - which egresses were stopped on purpose (Stop, End for everyone): any
 *   other end of a stream is a failure the host must see, never a quiet
 *   "ended" (never silently stop);
 * - each egress's push addresses and delivery (delay relay, backup server),
 *   sealed, so an instance that adopts a running stream after a restart can
 *   still retry and fail over, and names a delayed destination by its
 *   platform rather than Cue's media server.
 */

const DAY_S = 24 * 3600;
const stoppedKey = (egressId: string): string => `live:stopped:${egressId}`;
const deliveryKey = (egressId: string): string => `live:egress-delivery:${egressId}`;
const stoppedHere = new Set<string>();

export async function noteStoppedOnPurpose(egressId: string): Promise<void> {
  stoppedHere.add(egressId);
  await studioStore().set(stoppedKey(egressId), '1', DAY_S);
}

export async function stoppedOnPurpose(egressId: string): Promise<boolean> {
  if (stoppedHere.has(egressId)) return true;
  return (await studioStore().get(stoppedKey(egressId))) === '1';
}

export interface SavedDelivery { urls: string[]; metas: DeliveryMeta[] }

export async function saveDelivery(egressId: string, d: SavedDelivery): Promise<void> {
  await studioStore().set(deliveryKey(egressId), JSON.stringify({ sealed: seal(JSON.stringify(d)) }), DAY_S);
}

export async function loadDelivery(egressId: string): Promise<SavedDelivery | null> {
  const row = await readJson<{ sealed?: string } | null>(deliveryKey(egressId), null);
  if (!row?.sealed) return null;
  try {
    const d = JSON.parse(open(row.sealed)) as SavedDelivery;
    return Array.isArray(d.urls) && Array.isArray(d.metas) && d.urls.length === d.metas.length ? d : null;
  } catch {
    return null;
  }
}
