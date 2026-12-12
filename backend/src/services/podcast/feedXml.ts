import { notesHtml, notesPlain } from './showNotes';

/**
 * The podcast's RSS 2.0 feed with the Apple (itunes:) and Podcasting 2.0
 * (podcast:) namespaces. Pure: the controller gives it the show, the
 * episodes that are out and the public addresses; checked by
 * __checks__/podcast-feed.check.ts against Apple's required tags.
 *
 * References: Apple Podcasts for Creators "RSS feed requirements",
 * podcastindex.org namespace 1.0 (guid, locked, funding, txt, chapters,
 * transcript). The owner email is passed in only while the owner shows it
 * (emailExposure.ts); itunes:owner and the locked owner attribute follow it.
 */

export const NS = {
  itunes: 'http://www.itunes.com/dtds/podcast-1.0.dtd',
  podcast: 'https://podcastindex.org/namespace/1.0',
  atom: 'http://www.w3.org/2005/Atom',
  content: 'http://purl.org/rss/1.0/modules/content/',
} as const;

export interface FeedShow {
  title: string; author: string; description: string; language: string; explicit: boolean;
  category: string; subcategory?: string; ownerName?: string; ownerEmail?: string;
  type: 'episodic' | 'serial'; website?: string; guid: string; locked: boolean;
  coverUrl?: string; feedUrl: string; updatedAt: Date;
  /** podcast:funding links and podcast:txt entries (Podcasting 2.0), checked on save (distributionFields.ts). */
  funding?: ReadonlyArray<{ url: string; text: string }>;
  txt?: ReadonlyArray<{ purpose?: string; value: string }>;
}

export interface FeedTranscript { url: string; type: 'text/vtt' | 'application/x-subrip'; language?: string }

export interface FeedEpisode {
  guid: string; title: string; notes: string; season?: number; episode?: number; explicit?: boolean;
  publishedAt: Date; enclosureUrl: string; type: string; sizeBytes: number; durationSec: number;
  chaptersUrl?: string; transcripts: FeedTranscript[];
  /** "Made with Cue" (gap-growth-loops): the landing page address, appended to the notes on Free and when the host keeps it. */
  madeWith?: string;
  /** The host's tips and membership page (services/money/creatorMoney.ts), a "Support the show" line in the notes. */
  support?: string;
}

/** Characters XML 1.0 does not allow at all (most control characters, U+FFFE, U+FFFF, lone surrogates). */
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Text or attribute value safe in XML: the five special characters as references, forbidden characters removed. */
export function escapeXml(s: string): string {
  return s.replace(INVALID_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** RFC 2822 date, as RSS 2.0 pubDate and lastBuildDate need it. */
export const rfc2822 = (d: Date): string => d.toUTCString();

const el = (name: string, text: string) => `<${name}>${escapeXml(text)}</${name}>`;
const attrs = (a: Record<string, string | number | undefined>) =>
  Object.entries(a).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => ` ${k}="${escapeXml(String(v))}"`).join('');
const empty = (name: string, a: Record<string, string | number | undefined>) => `<${name}${attrs(a)}/>`;

function categoryXml(show: FeedShow): string {
  if (!show.category) return '';
  if (!show.subcategory) return empty('itunes:category', { text: show.category });
  return `<itunes:category${attrs({ text: show.category })}>${empty('itunes:category', { text: show.subcategory })}</itunes:category>`;
}

function ownerXml(show: FeedShow): string {
  if (!show.ownerEmail) return '';
  return `<itunes:owner>${el('itunes:name', show.ownerName || show.author || show.title)}${el('itunes:email', show.ownerEmail)}</itunes:owner>`;
}

function channelHead(show: FeedShow): string[] {
  const link = show.website || show.feedUrl;
  return [
    el('title', show.title),
    el('link', link),
    el('description', show.description || show.title),
    el('language', show.language),
    empty('atom:link', { href: show.feedUrl, rel: 'self', type: 'application/rss+xml' }),
    el('lastBuildDate', rfc2822(show.updatedAt)),
    el('generator', 'Cue'),
    el('itunes:author', show.author),
    el('itunes:summary', show.description || show.title),
    ...(show.coverUrl ? [
      empty('itunes:image', { href: show.coverUrl }),
      `<image>${el('url', show.coverUrl)}${el('title', show.title)}${el('link', link)}</image>`,
    ] : []),
    categoryXml(show),
    el('itunes:explicit', show.explicit ? 'true' : 'false'),
    ownerXml(show),
    el('itunes:type', show.type),
    el('podcast:guid', show.guid),
    `<podcast:locked${attrs({ owner: show.ownerEmail })}>${show.locked ? 'yes' : 'no'}</podcast:locked>`,
    ...(show.funding ?? []).map((f) => `<podcast:funding${attrs({ url: f.url })}>${escapeXml(f.text)}</podcast:funding>`),
    ...(show.txt ?? []).map((t) => `<podcast:txt${attrs({ purpose: t.purpose })}>${escapeXml(t.value)}</podcast:txt>`),
  ].filter(Boolean);
}

function itemXml(e: FeedEpisode): string {
  const attr = (u: string) => u.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const badge = `${e.support ? `<p><a href="${attr(e.support)}">Support the show</a></p>` : ''}${e.madeWith ? `<p>Made with <a href="${attr(e.madeWith)}">Cue</a></p>` : ''}`;
  const notes = notesHtml(e.notes);
  const html = badge ? `${notes || `<p>${e.title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`}${badge}` : notes;
  const parts = [
    el('title', e.title),
    el('description', html || e.title),
    el('content:encoded', html || e.title),
    el('itunes:summary', notesPlain(e.notes) || e.title),
    `<guid isPermaLink="false">${escapeXml(e.guid)}</guid>`,
    el('pubDate', rfc2822(e.publishedAt)),
    empty('enclosure', { url: e.enclosureUrl, length: Math.max(0, Math.round(e.sizeBytes)), type: e.type }),
    el('itunes:title', e.title),
    el('itunes:duration', String(Math.max(0, Math.round(e.durationSec)))),
    ...(e.season ? [el('itunes:season', String(e.season))] : []),
    ...(e.episode ? [el('itunes:episode', String(e.episode))] : []),
    el('itunes:episodeType', 'full'),
    ...(e.explicit !== undefined ? [el('itunes:explicit', e.explicit ? 'true' : 'false')] : []),
    ...(e.chaptersUrl ? [empty('podcast:chapters', { url: e.chaptersUrl, type: 'application/json+chapters' })] : []),
    ...e.transcripts.map((t) => empty('podcast:transcript', { url: t.url, type: t.type, language: t.language })),
  ];
  return `<item>${parts.join('')}</item>`;
}

/** The whole feed, newest episode first. */
export function buildFeed(show: FeedShow, episodes: ReadonlyArray<FeedEpisode>): string {
  const items = [...episodes].sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime()).map(itemXml);
  const ns = Object.entries(NS).map(([k, v]) => ` xmlns:${k}="${v}"`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"${ns}>\n<channel>\n${[...channelHead(show), ...items].join('\n')}\n</channel>\n</rss>\n`;
}
