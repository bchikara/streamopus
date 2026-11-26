/**
 * What the two start questions change. Pure (no React, no '@/' imports) so
 * __checks__/onboarding.check.mjs runs it directly.
 *
 * Answers set sensible starting points, never limits: every action stays
 * reachable (command menu, app bar), only what home leads with changes.
 */

export const MAKING = ['podcast', 'video', 'live', 'webinar', 'meetings'] as const;
export type Making = (typeof MAKING)[number];
export const COMPANY = ['solo', 'guests'] as const;
export type Company = (typeof COMPANY)[number];
export interface Answers { making: Making; company: Company }

export const MAKING_LABEL: Record<Making, { title: string; hint: string }> = {
  podcast: { title: 'A podcast', hint: 'Audio or video episodes' },
  video: { title: 'A video show', hint: 'Episodes for YouTube and socials' },
  live: { title: 'A live stream', hint: 'Streams to YouTube, Twitch and more' },
  webinar: { title: 'A webinar or class', hint: 'Slides, a demo, an audience' },
  meetings: { title: 'Meetings', hint: 'Calls you want to keep' },
};
export const COMPANY_LABEL: Record<Company, { title: string; hint: string }> = {
  solo: { title: 'Solo', hint: 'Just me on camera' },
  guests: { title: 'With guests', hint: 'People join from a link' },
};

export type VideoQuality = '720p' | '1080p';

export interface StartDefaults {
  /** Which keys home's console shows (Record always shows). */
  home: { goLive: boolean; book: boolean; guestLink: boolean; crew: boolean };
  /** Scene template id for a first setup (components/tape/setups/scenes/templates.ts); null is Blank. */
  setupTemplate: string | null;
  /** Seconds of 3-2-1 before a take (lib/studio/countdownSetting.ts). */
  countdownSec: number;
  /** Camera recording quality on this computer (contexts/RecordingContext). */
  videoQuality: VideoQuality;
}

/** No answers (skipped): home shows everything, as before onboarding existed. */
export const EVERYTHING: StartDefaults = {
  home: { goLive: true, book: true, guestLink: true, crew: true },
  setupTemplate: null,
  countdownSec: 3,
  videoQuality: '1080p',
};

const TEMPLATE: Record<Making, Record<Company, string | null>> = {
  podcast: { solo: 'podcast', guests: 'podcast' },
  video: { solo: null, guests: 'interview' },
  live: { solo: 'gaming', guests: 'talk' },
  webinar: { solo: 'webinar', guests: 'webinar' },
  meetings: { solo: null, guests: 'talk' },
};

/**
 * Riverside and Zencastr count down 3 s before a take; a class or webinar
 * gets a little longer to settle the room; live and meetings start at once.
 */
const COUNTDOWN: Record<Making, number> = { podcast: 3, video: 3, live: 0, webinar: 5, meetings: 0 };

/** Recorded shows keep full 1080p; live, webinars and meetings ease the computer at 720p while it also streams or shares. */
const QUALITY: Record<Making, VideoQuality> = { podcast: '1080p', video: '1080p', live: '720p', webinar: '720p', meetings: '720p' };

export function defaultsFor(a: Answers | null | undefined): StartDefaults {
  if (!a) return EVERYTHING;
  const guests = a.company === 'guests';
  return {
    home: {
      goLive: a.making === 'live' || a.making === 'webinar' || a.making === 'video',
      book: guests || a.making === 'webinar' || a.making === 'meetings',
      guestLink: guests,
      crew: guests,
    },
    setupTemplate: TEMPLATE[a.making][a.company],
    countdownSec: COUNTDOWN[a.making],
    videoQuality: QUALITY[a.making],
  };
}

export function isAnswers(v: unknown): v is Answers {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (MAKING as readonly unknown[]).includes(o.making) && (COMPANY as readonly unknown[]).includes(o.company);
}
