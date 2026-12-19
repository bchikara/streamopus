import { DIRECTORY_STATUSES, type DirectoryStatus, type IDirectoryEntry } from '../../models/Podcast';
import type { CheckId } from './feedValidation';

/**
 * The podcast directories a Cue-hosted show can be listed in, what each one
 * needs from the feed, where to submit, and how it proves the show is yours.
 * Pure: the Distribution tab and its checks read this list.
 *
 * Facts below come from each directory's public help pages as of 2026-11 and
 * were not checked against a live account; every line marked OWNER-CONFIRM
 * should be confirmed by submitting a real show once.
 *
 * - verify 'email-code': the directory emails a code to the owner email in
 *   the feed (itunes:email), so it must be in the feed while submitting.
 * - verify 'account': proven by signing in (no email in the feed needed).
 * - verify 'none': anyone may add a public feed.
 * - via: 'direct' is submitted by the owner; 'apple' / 'podcastindex' means
 *   the app lists shows from that directory by itself.
 */

export type Verify = 'email-code' | 'account' | 'none';

export interface Directory {
  id: string;
  name: string;
  /** Where the owner submits the feed; absent when the app only lists shows from another directory. */
  submitUrl?: string;
  via: 'direct' | 'apple' | 'podcastindex';
  verify: Verify;
  /** Short steps in plain words, shown on the card. */
  steps: string[];
  /** Feed checks this directory refuses a feed over. */
  requires: CheckId[];
  /** Hosts a "live" link may point to (https only). */
  hosts: RegExp;
  /** Usual wait after submitting, in words. */
  wait: string;
  /** A one-click add exists through an API (services/podcast/podcastIndex.ts). */
  api?: 'podcastindex';
}

const CORE: CheckId[] = ['title', 'author', 'description', 'artwork', 'category', 'explicit', 'language', 'episodes', 'enclosures', 'guids', 'itunes'];

export const DIRECTORIES: readonly Directory[] = [
  // OWNER-CONFIRM: Apple Podcasts Connect, "+" > New Show > "Add a show with an RSS feed"; ownership is the Apple Account, email optional.
  { id: 'apple', name: 'Apple Podcasts', submitUrl: 'https://podcastsconnect.apple.com/my-podcasts', via: 'direct', verify: 'account', requires: CORE,
    steps: ['Sign in to Apple Podcasts Connect with your Apple Account.', 'Choose New Show, then Add a show with an RSS feed.', 'Paste the feed link and submit for review.'],
    hosts: /^podcasts\.apple\.com$/, wait: 'Review usually takes 1 to 5 days.' },
  // OWNER-CONFIRM: Spotify for Creators, "Find an existing show", code emailed to the feed's itunes:email.
  { id: 'spotify', name: 'Spotify', submitUrl: 'https://creators.spotify.com/pod/dashboard/claim', via: 'direct', verify: 'email-code', requires: [...CORE, 'ownerEmail'],
    steps: ['Sign in to Spotify for Creators.', 'Choose Find an existing show and paste the feed link.', 'Enter the code Spotify emails to the owner email in the feed.'],
    hosts: /^open\.spotify\.com$/, wait: 'Usually live within a few hours.' },
  // OWNER-CONFIRM: YouTube Studio > Create > New podcast > "Submit RSS feed"; code emailed to the feed's email; episodes become videos with the cover.
  { id: 'youtube', name: 'YouTube Music', submitUrl: 'https://studio.youtube.com/', via: 'direct', verify: 'email-code', requires: [...CORE, 'ownerEmail'],
    steps: ['In YouTube Studio choose Create, then New podcast.', 'Choose Submit RSS feed and paste the feed link.', 'Enter the code YouTube emails to the owner email in the feed.'],
    hosts: /^(www\.|music\.)?youtube\.com$/, wait: 'Episodes appear over the next day.' },
  // OWNER-CONFIRM: Amazon Music for Podcasters (also lists on Audible); code emailed to the feed's email.
  { id: 'amazon', name: 'Amazon Music and Audible', submitUrl: 'https://podcasters.amazon.com/', via: 'direct', verify: 'email-code', requires: [...CORE, 'ownerEmail'],
    steps: ['Sign in to Amazon Music for Podcasters.', 'Choose Add or claim your podcast and paste the feed link.', 'Enter the code Amazon emails to the owner email in the feed.'],
    hosts: /^(music\.amazon\.[a-z.]+|www\.audible\.[a-z.]+)$/, wait: 'Usually live within 2 days.' },
  // OWNER-CONFIRM: iHeart's public submission form (account needed, no email code).
  { id: 'iheart', name: 'iHeartRadio', submitUrl: 'https://www.iheart.com/content/submit-your-podcast/', via: 'direct', verify: 'account', requires: CORE,
    steps: ['Open the iHeart podcast form and sign in.', 'Paste the feed link and fill in the form.'],
    hosts: /^www\.iheart\.com$/, wait: 'Review can take a few days.' },
  // OWNER-CONFIRM: Pocket Casts submit page takes any public feed.
  { id: 'pocketcasts', name: 'Pocket Casts', submitUrl: 'https://pocketcasts.com/submit/', via: 'direct', verify: 'none', requires: ['title', 'artwork', 'episodes', 'enclosures'],
    steps: ['Paste the feed link on the Pocket Casts submit page.'],
    hosts: /^(pca\.st|pocketcasts\.com|play\.pocketcasts\.com)$/, wait: 'Usually within an hour.' },
  // OWNER-CONFIRM: Overcast has no submit page; it lists shows found in Apple Podcasts.
  { id: 'overcast', name: 'Overcast', via: 'apple', verify: 'none', requires: CORE,
    steps: ['Nothing to submit: Overcast lists the show once Apple Podcasts does.'],
    hosts: /^overcast\.fm$/, wait: 'A day or two after Apple lists it.' },
  // OWNER-CONFIRM: podcastindex.org/add takes any public feed; the API add/byfeedurl needs a key with write rights.
  { id: 'podcastindex', name: 'Podcast Index', submitUrl: 'https://podcastindex.org/add', via: 'direct', verify: 'none', requires: ['title', 'episodes', 'enclosures', 'guids'], api: 'podcastindex',
    steps: ['Paste the feed link on Podcast Index\'s add page.', 'Apps built on it (Fountain, Podverse, Castamatic, Goodpods) pick it up from there.'],
    hosts: /^podcastindex\.org$/, wait: 'Usually within minutes.' },
  // OWNER-CONFIRM: Castbox lists shows from Apple; its creator page claims or adds a feed.
  { id: 'castbox', name: 'Castbox', submitUrl: 'https://castbox.fm/creator/channels', via: 'direct', verify: 'email-code', requires: [...CORE, 'ownerEmail'],
    steps: ['Castbox usually finds the show through Apple Podcasts.', 'To add it sooner, sign in to Castbox for creators and add the feed link.'],
    hosts: /^castbox\.fm$/, wait: 'A few days.' },
  // OWNER-CONFIRM: Deezer for Podcasters, code emailed to the feed's email.
  { id: 'deezer', name: 'Deezer', submitUrl: 'https://podcasters.deezer.com/', via: 'direct', verify: 'email-code', requires: [...CORE, 'ownerEmail'],
    steps: ['Sign in to Deezer for Podcasters and paste the feed link.', 'Enter the code Deezer emails to the owner email in the feed.'],
    hosts: /^(www\.)?deezer\.com$/, wait: 'Review can take a few days.' },
  // OWNER-CONFIRM: Podcast Addict's submit page takes any public feed.
  { id: 'podcastaddict', name: 'Podcast Addict', submitUrl: 'https://podcastaddict.com/submit', via: 'direct', verify: 'none', requires: ['title', 'artwork', 'episodes', 'enclosures'],
    steps: ['Paste the feed link on the Podcast Addict submit page.'],
    hosts: /^podcastaddict\.com$/, wait: 'Usually within a day.' },
];

export const directoryById = (id: string): Directory | undefined => DIRECTORIES.find((d) => d.id === id);

export interface DirectoryUpdate { status: DirectoryStatus; url?: string }

/** A status change from the owner, checked: a live link must be https on that directory's own site. */
export function directoryUpdate(dir: Directory, body: unknown): DirectoryUpdate | string {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (typeof b.status !== 'string' || !(DIRECTORY_STATUSES as readonly string[]).includes(b.status)) return 'Choose not submitted, submitted or live.';
  const status = b.status as DirectoryStatus;
  const raw = typeof b.url === 'string' ? b.url.trim() : '';
  if (!raw || status !== 'live') return { status };
  if (raw.length > 2000) return 'The link is too long.';
  let url: URL;
  try { url = new URL(raw); } catch { return `Paste the show's link from ${dir.name}, starting with https://`; }
  if (url.protocol !== 'https:' || url.username || url.password || !dir.hosts.test(url.hostname.toLowerCase())) return `That is not a ${dir.name} link. Copy it from the show's page in ${dir.name}.`;
  return { status, url: url.toString() };
}

/** The stored entries with one changed (dates kept or set as the status moves forward). */
export function applyDirectoryUpdate(entries: readonly IDirectoryEntry[], id: string, u: DirectoryUpdate, now: Date): IDirectoryEntry[] {
  const old = entries.find((e) => e.id === id);
  const next: IDirectoryEntry = {
    id, status: u.status, updatedAt: now,
    ...(u.url ? { url: u.url } : u.status === 'live' && old?.url ? { url: old.url } : {}),
    ...(u.status !== 'not-submitted' ? { submittedAt: old?.submittedAt ?? now } : {}),
    ...(u.status === 'live' ? { liveAt: old?.liveAt ?? now } : {}),
  };
  return [...entries.filter((e) => e.id !== id), next];
}
