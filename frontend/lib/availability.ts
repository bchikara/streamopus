/**
 * Can the creator use a platform or service right now, and whose move is it?
 * One vocabulary for every connect surface (publishing, comments, results,
 * going live, alert sources, meeting tools, cloud import, AI features).
 *
 * - 'ready': works now (connected, or nothing to connect).
 * - 'connect': Cue supports it; the creator signs in. Their action: a button.
 * - 'soon': built, but this Cue deployment has not turned it on yet (no OAuth
 *   app or key in the server's env). Not the creator's job, so the line says
 *   "coming soon to Cue" and offers nothing to press. Which env vars are
 *   missing is operator detail: start-up log and docs only, never this UI
 *   (backend utils/comingSoon.ts says the same words).
 * - 'not-available': the platform itself does not allow it (TikTok comments);
 *   the server's own reason is shown.
 *
 * Words match Linear's integrations list (Enabled / Connect), Stripe's
 * connected-account badges (one short status word, the next step beside it)
 * and Buffer's channel picker (networks Buffer has not shipped read "Coming
 * soon", muted, with no button).
 */

export type Availability = 'ready' | 'connect' | 'soon' | 'not-available';

export const AVAILABILITY_LABEL: Record<Availability, string> = {
  ready: 'Ready',
  connect: 'Connect',
  soon: 'Coming soon',
  'not-available': 'Not available',
};

/** "{what} is coming soon to Cue." plus what works meanwhile. */
export function comingSoonLine(what: string, fallback?: string, plural = false): string {
  return `${what} ${plural ? 'are' : 'is'} coming soon to Cue.${fallback ? ` ${fallback}` : ''}`;
}

/** The server's platform state ('ready' | 'not-set-up' | 'not-available') and whether an account is connected, as one Availability. */
export function availabilityOf(state: string | undefined, connected: boolean): Availability {
  if (state === 'not-available') return 'not-available';
  if (state !== 'ready') return 'soon';
  return connected ? 'ready' : 'connect';
}
