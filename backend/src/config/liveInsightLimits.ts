/**
 * Limits for the live insights features (live transcript in the studio, chat
 * peaks, the session engagement report). Kept apart from env and from the
 * shared rate limits so each number has one home.
 */

/** Live transcript lines kept per take; later lines are still shown live but not saved. */
export const LIVE_TRANSCRIPT_MAX_LINES = 5000;
/** Live transcript lines are an aid during the show: the take's real transcript replaces them. Deleted after this many days. */
export const LIVE_TRANSCRIPT_KEEP_DAYS = 90;
/** Highlights per take share the studio's mark cap (socket/handlers/markerHandlers.ts). */
export const LIVE_HIGHLIGHTS_PER_TAKE = 500;
/** Lines sent to the crew when the panel opens (newest). */
export const LIVE_TRANSCRIPT_READ_LINES = 2000;
/** A speaker who goes quiet: their waiting words are saved after this long without a new window. */
export const LIVE_TRANSCRIPT_QUIET_MS = 9000;

/** Chat peaks: messages are counted in windows of this length. */
export const CHAT_PEAK_WINDOW_MS = 10_000;
/** A window is a peak when it holds at least this many times the take's usual rate... */
export const CHAT_PEAK_RATIO = 3;
/** ...and at least this many messages (a take with almost no chat has no peaks). */
export const CHAT_PEAK_MIN_MESSAGES = 5;
/** Chat reacts after the moment (stream delay, typing): a clip counts a peak starting up to this long after its end. */
export const CHAT_PEAK_LAG_MS = 15_000;
/** At most this many peaks are kept per take (the strongest). */
export const CHAT_PEAK_MAX = 40;

/** Engagement report: top chatters listed. */
export const ENGAGEMENT_TOP_CHATTERS = 10;
/** Engagement report: drop-off points listed (largest first). */
export const ENGAGEMENT_DROP_OFFS = 5;
/** A fall in concurrent viewers counts as a drop-off when it loses at least this share of the viewers before it... */
export const ENGAGEMENT_DROP_SHARE = 0.2;
/** ...and at least this many viewers. */
export const ENGAGEMENT_DROP_MIN = 2;
