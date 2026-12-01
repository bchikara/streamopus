import { COVER_MAX, COVER_MIN } from './cover';
import { EPISODE_TYPES } from './feedCheck';
import { DIRECTORIES, type Directory } from './directories';

/**
 * The Distribution tab's checklist: the show's feed against what Apple
 * Podcasts and Spotify ask for (Apple "Podcast RSS feed requirements" and
 * "Artwork requirements"; Spotify for Creators "Podcast delivery
 * specification"), each line with a fix in plain words, and per directory
 * whether anything it refuses a feed over is still failing. Pure: the store
 * gathers the show, the live episodes, a look at their stored files and the
 * structure problems of the built feed (feedCheck.feedProblems).
 */

export type CheckId = 'title' | 'author' | 'description' | 'artwork' | 'category' | 'explicit' | 'language' | 'ownerEmail' | 'episodes' | 'enclosures' | 'guids' | 'itunes' | 'podcast20';
export type CheckState = 'pass' | 'warn' | 'fail';

export interface FeedCheckLine { id: CheckId; label: string; state: CheckState; detail: string; fix?: string }

export interface ValidationShow {
  title: string; author: string; description: string; category: string; language: string; explicit: boolean;
  hasEmail: boolean; emailVisible: boolean; guid: string;
  cover?: { type?: string; size?: number; color?: string };
}

export interface LiveEpisode { guid: string; title: string; type?: string; sizeBytes?: number }
/** What storage says about an episode's file (the newest few are looked at). */
export interface EnclosureProbe { guid: string; title: string; exists: boolean; size?: number; expected?: number }

export interface ValidationInput { show: ValidationShow; episodes: LiveEpisode[]; probes: EnclosureProbe[]; feedProblems: string[] }

const line = (id: CheckId, label: string, state: CheckState, detail: string, fix?: string): FeedCheckLine => ({ id, label, state, detail, ...(fix && state !== 'pass' ? { fix } : {}) });

function textChecks(s: ValidationShow): FeedCheckLine[] {
  return [
    line('title', 'Title', s.title.trim() ? 'pass' : 'fail', s.title.trim() || 'No title.', 'Add a title in Details.'),
    line('author', 'Author', s.author.trim() ? 'pass' : 'fail', s.author.trim() || 'No author.', 'Add the author in Details: the name listeners see under the title.'),
    line('description', 'Description', s.description.trim() ? 'pass' : 'fail', s.description.trim() ? `${s.description.trim().length} characters.` : 'No description.', 'Add a description in Details. Say who it is for and what each episode brings.'),
    line('category', 'Category', s.category ? 'pass' : 'fail', s.category || 'No category.', 'Pick a category in Details. Apple and Spotify sort shows by it.'),
    line('language', 'Language', /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(s.language) ? 'pass' : 'fail', s.language || 'No language.', 'Pick the language spoken in the show in Details.'),
    line('explicit', 'Explicit flag', 'pass', s.explicit ? 'Marked explicit.' : 'Marked clean.'),
  ];
}

function artworkCheck(c: ValidationShow['cover']): FeedCheckLine {
  const fail = (detail: string, fix: string) => line('artwork', 'Cover art', 'fail', detail, fix);
  if (!c) return fail('No cover.', `Add a square JPG or PNG cover in Details, ${COVER_MIN} to ${COVER_MAX} pixels; ${COVER_MAX} x ${COVER_MAX} is best.`);
  if (c.type !== 'image/jpeg' && c.type !== 'image/png') return fail('The cover is not a JPG or PNG.', 'Save the cover as JPG or PNG and upload it again.');
  const size = c.size ?? 0;
  if (size < COVER_MIN || size > COVER_MAX) return fail(`The cover is ${size} x ${size}.`, `Upload a cover from ${COVER_MIN} to ${COVER_MAX} pixels square.`);
  if (c.color === 'cmyk' || c.color === 'gray') {
    return fail(`The cover is saved in ${c.color === 'cmyk' ? 'CMYK (print colours)' : 'greyscale'}.`, 'Apple needs RGB. In your image editor, change the colour mode to RGB, export again and upload.');
  }
  const best = size === COVER_MAX ? '' : ` ${COVER_MAX} x ${COVER_MAX} looks sharpest.`;
  if (c.color === 'palette' || c.color === 'unknown' || !c.color) {
    const why = c.color === 'palette' ? 'saved with a limited colour palette' : 'colours could not be read';
    return line('artwork', 'Cover art', 'warn', `${size} x ${size}, ${why}.`, `If Apple refuses it, export the cover as an RGB JPG or 24-bit PNG and upload it again.${best}`);
  }
  return line('artwork', 'Cover art', best ? 'warn' : 'pass', `${size} x ${size} ${c.type === 'image/png' ? 'PNG' : 'JPG'}, RGB.`, best.trim());
}

function emailCheck(s: ValidationShow): FeedCheckLine {
  if (!s.hasEmail) return line('ownerEmail', 'Owner email', 'fail', 'No owner email.', 'Add an owner email in Details. Spotify, YouTube and Amazon send the code that proves the show is yours there.');
  if (!s.emailVisible) return line('ownerEmail', 'Owner email', 'warn', 'Hidden from the feed.', 'Show it in the feed for a few days (below) while a directory sends its code.');
  return line('ownerEmail', 'Owner email', 'pass', 'In the feed, where directories send their codes.');
}

const problemsMatching = (problems: string[], re: RegExp) => problems.filter((p) => re.test(p));

function episodeChecks(input: ValidationInput): FeedCheckLine[] {
  const n = input.episodes.length;
  const out = [line('episodes', 'At least one episode', n ? 'pass' : 'fail', n ? `${n} live episode${n === 1 ? '' : 's'}.` : 'Nothing in the feed yet.', 'Publish an episode. Directories refuse an empty feed.')];
  const bad = [
    ...problemsMatching(input.feedProblems, /enclosure/).map((p) => p.replace(/^item (\d+):/, 'Episode $1:')),
    ...input.episodes.filter((e) => e.type && !(EPISODE_TYPES as readonly string[]).includes(e.type)).map((e) => `"${e.title}" is a file type podcast apps do not play.`),
    ...input.probes.filter((p) => !p.exists).map((p) => `"${p.title}": the file is missing.`),
    ...input.probes.filter((p) => p.exists && p.expected && p.size !== p.expected).map((p) => `"${p.title}": the file size does not match the feed.`),
  ];
  if (!n) out.push(line('enclosures', 'Episode files reachable', 'warn', 'No episode to check yet.'));
  else out.push(line('enclosures', 'Episode files reachable', bad.length ? 'fail' : 'pass', bad.length ? bad.slice(0, 3).join(' ') : `Checked the newest ${input.probes.length}.`, 'Open the episode and choose Try again; if it still fails, publish it again from the export.'));
  return out;
}

function feedFormatChecks(input: ValidationInput): FeedCheckLine[] {
  const p = input.feedProblems;
  const guidBad = [...problemsMatching(p, /guid/), ...(input.episodes.some((e) => !e.guid) ? ['an episode has no guid'] : [])];
  const itunes = p.filter((x) => !/guid|enclosure|podcast:|itunes:(owner|email|image|category)/.test(x));
  const p20 = problemsMatching(p, /podcast:(locked|funding|txt)/);
  return [
    line('guids', 'Episode and show IDs', guidBad.length ? 'fail' : 'pass', guidBad.length ? guidBad.join('; ') : 'Every episode has its own ID; the show has a podcast:guid.', 'Contact support: IDs are made by Cue and should never clash.'),
    line('itunes', 'Feed format (RSS and Apple tags)', itunes.length ? 'fail' : 'pass', itunes.length ? itunes.slice(0, 3).join('; ') : 'RSS 2.0 with the tags Apple reads.', 'Fill in the missing details; the feed is rebuilt each time an app checks it.'),
    line('podcast20', 'Podcasting 2.0 tags', p20.length ? 'warn' : 'pass', p20.length ? p20.join('; ') : 'guid and locked, plus any funding and verification tags.', 'Fix the funding link or verification text below.'),
  ];
}

/** The whole checklist, in the order the tab shows it. */
export function validateFeed(input: ValidationInput): FeedCheckLine[] {
  const t = textChecks(input.show);
  return [t[0], t[1], t[2], artworkCheck(input.show.cover), t[3], t[5], t[4], emailCheck(input.show), ...episodeChecks(input), ...feedFormatChecks(input)];
}

export interface DirectoryReadiness { ready: boolean; blocking: Array<{ id: CheckId; label: string; fix?: string }> }

/** Whether a directory would take the feed now: none of its required checks fails (an email-code directory also needs the email in the feed). */
export function readinessFor(dir: Directory, checks: readonly FeedCheckLine[]): DirectoryReadiness {
  const blocking = checks.filter((c) => dir.requires.includes(c.id) && (c.state === 'fail' || (c.id === 'ownerEmail' && dir.verify === 'email-code' && c.state !== 'pass')));
  return { ready: blocking.length === 0, blocking: blocking.map((c) => ({ id: c.id, label: c.label, ...(c.fix ? { fix: c.fix } : {}) })) };
}

export const allReadiness = (checks: readonly FeedCheckLine[]) => DIRECTORIES.map((d) => ({ id: d.id, ...readinessFor(d, checks) }));
