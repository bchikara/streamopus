import type { Layer, Scene } from './sceneSchema';

/**
 * Who may run the slides and draw on them (tracker web-slides P2, web-annotation P3).
 * The host and producers always may. A guest may once the host or a producer
 * turned on "Can advance slides" for them (Session.presenters), the way
 * StreamYard and Zoom hand a deck to a named presenter. Pure: checked by
 * utils/__checks__/presenter.check.ts.
 */

export type PresenterRole = 'host' | 'producer' | 'guest';

export function maySlide(role: PresenterRole | null | undefined, userId: string | undefined, presenters: readonly string[]): boolean {
  if (role === 'host' || role === 'producer') return true;
  return role === 'guest' && Boolean(userId) && presenters.includes(String(userId));
}

/** Only crew may grant, only to a guest on the crew, never to the host or a producer (they can already). */
export function mayGrant(granter: PresenterRole | null | undefined, targetRole: PresenterRole | null | undefined): boolean {
  return (granter === 'host' || granter === 'producer') && targetRole === 'guest';
}

/** A click-to-advance slideshow with at least one picture. */
export const isDeck = (l: Layer): boolean => l.type === 'slideshow' && l.props.advance === 'click' && String(l.props.srcs ?? '').split('|').some(Boolean);

/** A deck on the on-air scene or a scene inside it, by layer id. */
export function findDeck(scene: Scene | null | undefined, layerId: string): Layer | null {
  if (!scene) return null;
  const all = [scene, ...(scene.nested ?? [])].flatMap((s) => s.layers);
  return all.find((l) => l.id === layerId && isDeck(l)) ?? null;
}

/** Whether a scene (or a scene shown inside it) has a deck: a switch to one without is the presentation stopping. */
export function hasDeck(scene: Scene | null | undefined): boolean {
  if (!scene) return false;
  return [scene, ...(scene.nested ?? [])].some((s) => s.layers.some(isDeck));
}

export const deckSrcs = (l: Layer): string[] => String(l.props.srcs ?? '').split('|').filter(Boolean);

export const MAX_NOTE_CHARS = 4000;

/** Speaker notes as stored: plain text, no control characters except new lines and tabs, bounded. */
export function cleanNote(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  return raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, MAX_NOTE_CHARS);
}

/** Text pdftotext printed for a whole PDF: pages are split by form feeds; each becomes that slide's default notes. */
export function splitPageText(all: string, pages: number): string[] {
  const parts = all.split('\f');
  return Array.from({ length: pages }, (_, i) => (cleanNote((parts[i] ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()) ?? ''));
}
