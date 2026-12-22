/**
 * What of a session each role may read (GET /api/sessions/:id). The host
 * reads everything. Producers manage the invite list with the host (POST and
 * DELETE /invites allow them), so they read it too, with crew emails so the
 * studio can tell who has opened their link; stream keys, join links and
 * internals stay hidden (producers get the links from /invite-links).
 * Guests see the room only.
 */

export type ViewerRole = 'host' | 'producer' | 'guest';

const INTERNAL = ['streamDestinations', 'activeStreams', 'shareToken', 'producerToken', 'removed', 'participants', 'programRecording', 'audioOnlyTakeIds'] as const;

/** Top-level fields to drop for this role. */
export function hiddenSessionFields(role: ViewerRole): string[] {
  if (role === 'host') return [];
  if (role === 'producer') return [...INTERNAL];
  // Who is knocking (and who was turned away) is for the host and producers only (services/meetingLobby.ts).
  return ['invitees', 'waiting', 'lobbyDenied', 'askDenied', ...INTERNAL];
}

/** Whether crew entries keep their email for this role. */
export const seesCrewEmails = (role: ViewerRole): boolean => role !== 'guest';

/** The join link resolves as the producer link: the page says so before anyone enters. */
export const isProducerLink = (producerToken: string | undefined | null, token: string): boolean =>
  Boolean(producerToken) && producerToken === token;
