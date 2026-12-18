/**
 * How a studio socket event changes one participant entry
 * (hooks/useStudioParticipantSync.ts). Pure, so the batch form used for the
 * joiner's list (`existing-participants`, the whole room at once) is checked
 * to give exactly what merging the people one by one gave:
 * __checks__/participants-store.check.mjs.
 */

export interface Descriptor {
  socketId?: string; userId?: string; userName?: string; role?: string;
  isCameraOn?: boolean; isMicOn?: boolean; isScreenSharing?: boolean;
}

export interface Entry {
  socketId: string; userId: string; userName: string; role: string;
  stream: MediaStream | null; screenStream: MediaStream | null;
  isCameraOn: boolean; isMicOn: boolean; hasRaisedHand: boolean; isScreenSharing: boolean;
  connectionState: string; photo?: string | null;
}

/** The key an event is about: the user id, else the socket id. */
export const keyOf = (d: { userId?: string; socketId?: string }): string => d.userId || d.socketId || '';

/** One person joined or was listed: what the socket says, over what is already known of them. */
export function mergeDescriptor<E extends Entry>(existing: E | undefined, data: Descriptor, key: string): E {
  // Exactly the fields the studio always wrote for a join (nothing else is carried over), so the batch is the same.
  return {
    socketId: data.socketId || existing?.socketId || '',
    userId: data.userId || existing?.userId || key,
    userName: data.userName || existing?.userName || 'Guest',
    role: data.role || existing?.role || 'guest',
    stream: existing?.stream ?? null,
    screenStream: existing?.screenStream ?? null,
    isCameraOn: data.isCameraOn ?? existing?.isCameraOn ?? true,
    isMicOn: data.isMicOn ?? existing?.isMicOn ?? true,
    hasRaisedHand: existing?.hasRaisedHand ?? false,
    isScreenSharing: data.isScreenSharing ?? existing?.isScreenSharing ?? false,
    connectionState: existing?.connectionState || 'connecting',
    photo: existing?.photo ?? null,
  } as E;
}

/** The joiner's whole list in one change: one new map, not one per person (O(N), not O(N x N)). */
export function mergeAll<E extends Entry>(map: ReadonlyMap<string, E>, list: ReadonlyArray<Descriptor>): ReadonlyMap<string, E> {
  if (!list.length) return map;
  const next = new Map(map);
  for (const d of list) {
    const key = keyOf(d);
    if (key) next.set(key, mergeDescriptor(next.get(key), d, key));
  }
  return next;
}
