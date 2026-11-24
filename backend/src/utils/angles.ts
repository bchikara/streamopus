/**
 * Multicam: which camera angle is shown, over SOURCE time. Mirrors frontend lib/edit/angles.ts
 * (same rules, same numbers; frontend lib/edit/__checks__/angles.check.mjs and
 * services/export/__checks__/export-multicam.check.ts hold both to them).
 *
 * A person (or a room camera, which is a person with a picture and no voice) can have several
 * cameras in a take. `doc.angles` lists switch points anchored to SOURCE time, like layouts, so a
 * switch stays on the words it was put on through cuts, reorders and speed changes:
 *   - `cam` is a camera's track id: from `at` the picture is that camera alone, full frame (the
 *     Premiere / Final Cut "cut to angle"), and that person keeps that camera afterwards;
 *   - `cam` EVERYONE ('*'): back to the layout row, each person on the camera they last had.
 * Before the first switch, and in an edit without any, nothing changes: the layout row and each
 * person's main camera, exactly as before multicam existed.
 * A switch to a camera that is not in the take (or whose person is hidden) counts as EVERYONE.
 */

export const EVERYONE = '*';
export const MAX_ANGLES = 1000;
const EPS = 0.0005;

export interface EditAngle { id: string; at: number; cam: string }
/** What the picture is at a moment: `solo` the person shown alone (on `cams[solo]`), and each person's camera. */
export interface Shot { solo?: string; cams: Map<string, string> }

/** The switches in time order; at one moment the later one listed wins. */
export function sortedAngles(list: ReadonlyArray<EditAngle> | undefined): EditAngle[] {
  return [...(list ?? [])].sort((a, b) => a.at - b.at);
}

/**
 * The shot at a SOURCE time. `owners`: camera track id to the person it belongs to, for the
 * people shown (hidden people left out). `sorted`: sortedAngles(doc.angles), passed in so a
 * caller asking about many moments sorts once.
 */
export function shotAt(sorted: ReadonlyArray<EditAngle>, owners: ReadonlyMap<string, string>, source: number): Shot {
  const cams = new Map<string, string>();
  let solo: string | undefined;
  for (const a of sorted) {
    if (a.at > source + EPS) break;
    const person = owners.get(a.cam);
    if (person) { cams.set(person, a.cam); solo = person; } else solo = undefined;
  }
  return solo ? { solo, cams } : { cams };
}
