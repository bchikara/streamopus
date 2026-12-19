/**
 * A guest who comes back on another device (or after clearing the browser) is
 * a new guest account: the join link makes one per browser. Their old seat on
 * stage stays behind, empty, and the new account waits backstage. The host or
 * a producer can hand the old seat to the new account in one click (socket
 * stage:take-seat): same place in the stream order, same framing.
 *
 * Never automatic. A name is only what someone typed, so anyone holding the
 * link could type "Sam" and walk onto the stage; a person who runs the show
 * looks at the backstage preview and decides. Pure; checked by
 * utils/__checks__/seat-handoff.check.ts.
 */

export interface SeatCrew { userId: string; name: string; role: string }
export interface SeatLookEntry { userId: string }
export interface Seats<L extends SeatLookEntry> { stage: string[]; order: string[]; looks: L[] }

const norm = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The empty seat `to` may take back: a guest on stage, not in the room, with
 * the same name as `to`. Null when there is none, or more than one (then the
 * host decides by hand).
 */
export function staleSeatFor(to: string, crew: SeatCrew[], stage: string[], present: ReadonlySet<string>): string | null {
  const me = crew.find((c) => c.userId === to && c.role === 'guest');
  if (!me || !norm(me.name) || stage.includes(to)) return null;
  const seats = crew.filter((c) => c.role === 'guest' && c.userId !== to && stage.includes(c.userId) && !present.has(c.userId) && norm(c.name) === norm(me.name));
  return seats.length === 1 ? seats[0].userId : null;
}

/** The seats with `from` replaced by `to` everywhere, keeping order and framing. */
export function handOver<L extends SeatLookEntry>(seats: Seats<L>, from: string, to: string): Seats<L> {
  const swap = (id: string) => (id === from ? to : id);
  const unique = (ids: string[]) => ids.filter((id, i) => ids.indexOf(id) === i);
  return {
    stage: unique(seats.stage.map(swap)),
    order: unique(seats.order.map(swap)),
    looks: seats.looks.filter((l) => l.userId !== to).map((l) => (l.userId === from ? { ...l, userId: to } : l)),
  };
}
