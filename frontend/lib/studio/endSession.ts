/**
 * What "End for everyone" says (studio roles audit #4). StreamYard's "End
 * broadcast" and Restream's End name the destinations they stop; while a
 * stream is going out Cue says the same, since ending the session ends the
 * stream on every platform (backend services/showEnd.ts). Off air it says
 * only what it closes.
 */

export interface EndConfirm { title: string; body: string; confirmLabel: string }

/** `platforms` are the names the live status gives ("YouTube", "Twitch"); `uploadWarning` replaces the body when footage is still uploading. */
export function endConfirm(live: { live: boolean; platforms: string[] }, uploadWarning: string | null): EndConfirm {
  if (!live.live) {
    return { title: 'End this session for everyone?', body: uploadWarning ?? 'This closes the room for everyone and stops any recording. Footage already captured keeps uploading.', confirmLabel: 'End session' };
  }
  const names = Array.from(new Set(live.platforms));
  const where = names.length === 0 ? 'every destination' : names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const ends = `This ends the live stream on ${where}, closes the room for everyone and stops any recording.`;
  return { title: 'End the live stream and the session?', body: uploadWarning ? `${ends} ${uploadWarning}` : `${ends} Footage already captured keeps uploading.`, confirmLabel: 'End stream and session' };
}
