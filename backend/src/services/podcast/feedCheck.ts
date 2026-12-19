import { NS } from './feedXml';

/**
 * Is the feed what Apple Podcasts asks for? Two views of the same rules:
 * `readiness` from the show's fields (shown on the podcast page as a short
 * list of what is still missing) and `feedProblems` from the finished XML
 * (run by __checks__/podcast-feed.check.ts and the e2e test). Pure.
 *
 * Apple's required channel tags: title, description, itunes:image,
 * language, itunes:category, itunes:explicit; recommended: itunes:author,
 * link, itunes:owner (the email Apple sends the verification code to).
 * Every item: title, enclosure (url, length, type), guid; pubDate and
 * itunes:duration recommended. Episode files: MP3, M4A (AAC), MP4, MOV.
 */

export const EPISODE_TYPES = ['audio/mpeg', 'audio/x-m4a', 'audio/mp4', 'video/mp4', 'video/quicktime'] as const;

export interface ReadinessInput {
  title: string; author: string; description: string; hasCover: boolean;
  category: string; language: string; ownerEmail?: string; liveEpisodes: number;
}

export interface Missing { field: string; message: string }

/** What the show still needs before Apple and Spotify accept the feed; empty when it is ready to submit. */
export function readiness(p: ReadinessInput): Missing[] {
  const out: Missing[] = [];
  if (!p.title.trim()) out.push({ field: 'title', message: 'Add a title.' });
  if (!p.author.trim()) out.push({ field: 'author', message: 'Add the author (the name listeners see under the title).' });
  if (!p.description.trim()) out.push({ field: 'description', message: 'Add a description.' });
  if (!p.hasCover) out.push({ field: 'cover', message: 'Add cover art (square JPG or PNG, 3000 x 3000 is best).' });
  if (!p.category) out.push({ field: 'category', message: 'Pick a category.' });
  if (!p.language) out.push({ field: 'language', message: 'Pick a language.' });
  if (!p.ownerEmail) out.push({ field: 'ownerEmail', message: 'Add an owner email. Apple sends the code that proves the show is yours there.' });
  if (p.liveEpisodes === 0) out.push({ field: 'episodes', message: 'Publish at least one episode.' });
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const tagIn = (xml: string, tag: string) => new RegExp(`<${tag}[\\s>/]`).test(xml);
const textOf = (xml: string, tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1];

function channelProblems(channel: string): string[] {
  const out: string[] = [];
  for (const t of ['title', 'link', 'description', 'language', 'itunes:author', 'itunes:image', 'itunes:category', 'itunes:explicit', 'itunes:owner', 'itunes:email', 'podcast:guid', 'podcast:locked']) {
    if (!tagIn(channel, t)) out.push(`channel: missing <${t}>`);
  }
  const explicit = textOf(channel, 'itunes:explicit');
  if (explicit !== undefined && !['true', 'false'].includes(explicit)) out.push('channel: itunes:explicit must be true or false');
  const image = /<itunes:image href="([^"]+)"/.exec(channel)?.[1];
  if (image !== undefined && !/^https?:\/\//.test(image)) out.push('channel: itunes:image href is not a web address');
  const locked = textOf(channel, 'podcast:locked');
  if (locked !== undefined && !['yes', 'no'].includes(locked)) out.push('channel: podcast:locked must be yes or no');
  const guid = textOf(channel, 'podcast:guid');
  if (guid !== undefined && !UUID.test(guid)) out.push('channel: podcast:guid is not a UUID');
  for (const m of channel.matchAll(/<podcast:funding([^>]*)>([^<]*)<\/podcast:funding>/g)) {
    if (!/\burl="https?:\/\/[^"]+"/.test(m[1])) out.push('channel: podcast:funding url is not a web address');
    if (!m[2].trim() || m[2].length > 128) out.push('channel: podcast:funding text must be 1 to 128 characters');
  }
  for (const m of channel.matchAll(/<podcast:txt[^>]*>([^<]*)<\/podcast:txt>/g)) {
    if (!m[1].trim() || m[1].length > 4000) out.push('channel: podcast:txt must be 1 to 4000 characters');
  }
  return out;
}

function itemProblems(item: string, n: number): string[] {
  const out: string[] = [];
  for (const t of ['title', 'guid', 'pubDate', 'enclosure', 'itunes:duration']) if (!tagIn(item, t)) out.push(`item ${n}: missing <${t}>`);
  const enc = /<enclosure ([^>]*)\/>/.exec(item)?.[1] ?? '';
  const attr = (a: string) => new RegExp(`\\b${a}="([^"]*)"`).exec(enc)?.[1];
  const url = attr('url');
  const length = attr('length');
  const type = attr('type');
  if (enc) {
    if (!url || !/^https?:\/\//.test(url)) out.push(`item ${n}: enclosure url is not a web address`);
    if (!length || !/^[1-9]\d*$/.test(length)) out.push(`item ${n}: enclosure length must be the file size in bytes`);
    if (!type || !(EPISODE_TYPES as readonly string[]).includes(type)) out.push(`item ${n}: enclosure type ${type ?? '(none)'} is not one Apple plays`);
  }
  const date = textOf(item, 'pubDate');
  if (date !== undefined && Number.isNaN(Date.parse(date))) out.push(`item ${n}: pubDate is not a date`);
  return out;
}

/** Structural problems of a finished feed against Apple's requirements; empty when it passes. */
export function feedProblems(xml: string): string[] {
  const out: string[] = [];
  if (!xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')) out.push('missing the XML declaration');
  if (!/<rss version="2.0"/.test(xml)) out.push('not RSS 2.0');
  for (const [prefix, uri] of Object.entries(NS)) if (!xml.includes(`xmlns:${prefix}="${uri}"`)) out.push(`namespace ${prefix} not declared`);
  const channel = /<channel>([\s\S]*?)(<item>|<\/channel>)/.exec(xml)?.[1];
  if (channel === undefined) return [...out, 'no <channel>'];
  out.push(...channelProblems(channel));
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
  items.forEach((item, i) => out.push(...itemProblems(item, i + 1)));
  const guids = items.map((i) => /<guid[^>]*>([^<]*)<\/guid>/.exec(i)?.[1]);
  if (new Set(guids).size !== guids.length) out.push('two items share a guid');
  return out;
}
