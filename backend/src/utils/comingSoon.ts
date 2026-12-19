/**
 * The one creator-facing line for a feature this Cue deployment has not
 * turned on yet (no OAuth app or key in the server's env). It says the
 * feature is on its way, never what to set on the server: a creator on hosted
 * Cue cannot act on that. Which env vars are missing goes to the start-up
 * log (services/social/config.ts logSocialSetup) and the docs instead.
 */
export const comingSoon = (what: string, plural = false): string => `${what} ${plural ? 'are' : 'is'} coming soon to Cue.`;
