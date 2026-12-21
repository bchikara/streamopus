/**
 * What a meeting kept, and where the host goes when it ends (mtg-plain-call
 * with recording). Pure, so __checks__/after-call.check.mjs runs it with
 * nothing started.
 *
 * Zoom, Teams and Meet: a call's recording is reached by a link straight to
 * its player (Zoom's "Cloud recording is now available", Teams' recap, Meet's
 * Drive link); a call that kept nothing ends back on home. So:
 * - notes on: the meeting's page (notes, transcript, and the recording line);
 * - just a call, recorded: the recording's Library page (player, Saved state);
 * - just a call, not recorded: Today. No empty page.
 */

export type VideoState = 'none' | 'recording' | 'saving' | 'ready' | 'failed';
export interface VideoInfo { state: VideoState; libraryKey: string | null }

/** Where the host lands after ending. `video` is null when it could not be read: a plain call then goes home. */
export function afterEndPath(i: { notes: boolean; meetingId: string; video: VideoInfo | null }): string {
  if (i.notes) return i.meetingId ? `/dashboard/library/meeting/${i.meetingId}` : '/dashboard/library?tab=meetings';
  if (i.video && i.video.state !== 'none' && i.video.libraryKey) return `/dashboard/library/${i.video.libraryKey}`;
  return '/dashboard';
}

/** The one line under a meeting's title about what was kept. `where`: "the Library" or "the host's Library". */
export function videoLineText(i: { notes: boolean; live: boolean; state: VideoState; where: string }): string {
  const open = i.live ? 'Still open. ' : '';
  if (i.state === 'none') {
    if (i.notes) return i.live ? 'Still open. Lines are added while people talk.' : 'Transcript only. No audio or video was saved.';
    return i.live ? 'Still open. Nothing is being saved.' : 'Just a call. Nothing was saved.';
  }
  if (i.state === 'recording') return `${open}This ${i.notes ? 'meeting' : 'call'} is being recorded.`;
  if (i.state === 'saving') return `${open}Recorded. The video is being saved to ${i.where}.`;
  if (i.state === 'ready') return `${open}Recorded. The video is in ${i.where}.`;
  return `${open}Recorded, but the video could not be saved.`;
}

/** The link's words next to the line, when the reader may open the recording. */
export function videoLinkLabel(state: VideoState): string | null {
  if (state === 'none' || state === 'failed') return null;
  return state === 'ready' ? 'Watch the recording' : 'Open in the Library';
}

/** The delete confirmation's body: what goes and what stays. */
export function deleteBody(i: { notes: boolean; state: VideoState }): string {
  if (!i.notes) return i.state === 'none' ? 'This call is removed from Meetings. Nothing else was saved.' : 'This call is removed from Meetings. The recording stays in the Library.';
  return i.state === 'none' ? 'The transcript waits in the Trash for 30 days, then is deleted for good. Nothing else was saved.' : 'The transcript waits in the Trash for 30 days, then is deleted for good. The recording stays in the Library.';
}
