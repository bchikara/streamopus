/**
 * The large meeting's gallery as rules (Zoom's paged gallery, 25 a page on a
 * desktop; Meet's tiles): how many tiles fit this screen, the order people
 * appear in, which page shows whom, and the grid's shape.
 *
 * Order is stable on purpose: you first, then the pinned or spotlit person,
 * then raised hands in the order they went up, then everyone in join order.
 * Speaking does not move anyone between pages (Zoom's default; Meet's
 * reshuffling makes people lose the face they were watching); the person
 * talking is always one click away in speaker view.
 *
 * Pure: __checks__/large-meeting.check.mjs.
 */

export type MeetingView = 'gallery' | 'speaker';

/** Tiles per page for a screen this size; the desktop maximum comes from the server (MEETING_PAGE_SIZE). */
export function pageSizeFor(width: number, height: number, desktopMax: number): number {
  const max = Math.max(4, Math.floor(desktopMax));
  if (width < 640) return Math.min(max, height > width * 1.4 ? 6 : 4);
  if (width < 1024) return Math.min(max, 9);
  if (width < 1440) return Math.min(max, 16);
  return max;
}

export interface OrderInput {
  ids: readonly string[];
  me: string;
  featured: string | null;
  hands: readonly string[];
  joinedAt: Readonly<Record<string, number>>;
}

export function tileOrder(i: OrderInput): string[] {
  const present = new Set(i.ids);
  const out: string[] = [];
  const put = (id: string | null | undefined) => { if (id && present.has(id) && !out.includes(id)) out.push(id); };
  put(i.me);
  put(i.featured);
  for (const h of i.hands) put(h);
  const rest = i.ids.filter((id) => !out.includes(id)).sort((a, b) => (i.joinedAt[a] ?? 0) - (i.joinedAt[b] ?? 0) || a.localeCompare(b));
  return [...out, ...rest];
}

export interface Page { ids: string[]; page: number; pages: number }

/** The page asked for, kept in range when people leave. */
export function pageOf(order: readonly string[], page: number, size: number): Page {
  const per = Math.max(1, Math.floor(size));
  const pages = Math.max(1, Math.ceil(order.length / per));
  const p = Math.min(Math.max(0, Math.floor(page)), pages - 1);
  return { ids: order.slice(p * per, p * per + per), page: p, pages };
}

/** Columns and rows for n tiles in a landscape area (2x2, 3x3, 4x4, 5x5 ...). */
export function gridShape(n: number, portrait = false): { cols: number; rows: number } {
  if (n <= 1) return { cols: 1, rows: 1 };
  if (portrait) {
    const cols = n <= 4 ? 2 : n <= 9 ? 2 : 3;
    return { cols, rows: Math.ceil(n / cols) };
  }
  const cols = Math.ceil(Math.sqrt(n));
  return { cols, rows: Math.ceil(n / cols) };
}

/** People shown in the speaker view's strip: the latest speakers first, then the page, without the featured person. */
export function stripOf(order: readonly string[], speakers: readonly string[], featured: string | null, max: number): string[] {
  const out: string[] = [];
  for (const id of [...speakers, ...order]) {
    if (out.length >= max) break;
    if (id !== featured && !out.includes(id) && order.includes(id)) out.push(id);
  }
  return out;
}
