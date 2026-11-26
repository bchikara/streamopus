// Check for the podcast RSS feed (../feedXml.ts) against Apple's requirements (../feedCheck.ts):
// namespaces, required channel and item tags, enclosure url/length/type, XML escaping of every
// user-written field (titles, notes, category "&", emails), well-formed XML (a small tag-stack
// parser below), podcast:guid / locked / chapters / transcript, newest first; the show-notes
// sanitizer (../showNotes.ts); the readiness list; words to transcript cues (../transcriptCues.ts).
//
//   run (from backend/):  npx tsx src/services/podcast/__checks__/podcast-feed.check.ts
//
// Pure: nothing running.

import { buildFeed, escapeXml, NS, type FeedEpisode, type FeedShow } from '../feedXml';
import { feedProblems, readiness } from '../feedCheck';
import { notesHtml, notesPlain, sanitizeNotesHtml } from '../showNotes';
import { wordsToCues } from '../transcriptCues';
import { validCategory } from '../categories';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  ok   ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

/** Well-formed enough for a feed: every tag closed in order, attributes quoted, only the five named references or numeric ones, no raw < or & in text. */
function wellFormed(xml: string): string | null {
  const body = xml.replace(/^<\?xml[^?]*\?>\s*/, '');
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|([^<]+)|(<)/g;
  for (const m of body.matchAll(re)) {
    if (m[6]) return `stray < at ${m.index}`;
    if (m[5] !== undefined) {
      const bad = /&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.exec(m[5]);
      if (bad) return `bare & in text at ${(m.index ?? 0) + bad.index}`;
      continue;
    }
    const attrs = m[3] ?? '';
    if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.test(attrs)) return `bare & in attributes of <${m[2]}>`;
    if (m[1]) { if (stack.pop() !== m[2]) return `</${m[2]}> closes the wrong tag`; }
    else if (!m[4]) stack.push(m[2]);
  }
  return stack.length ? `unclosed <${stack[stack.length - 1]}>` : null;
}

const show: FeedShow = {
  title: 'Tom & Jerry\'s "Show" <live>', author: 'A & B', description: 'Talk about <b>things</b> & stuff', language: 'en',
  explicit: false, category: 'Society & Culture', subcategory: 'Documentary', ownerName: 'Owner', ownerEmail: 'owner@cue.invalid',
  type: 'episodic', website: 'https://cue.invalid/show?a=1&b=2', guid: '917393e3-1b1e-5cef-ace4-edaa54e1f810', locked: true,
  coverUrl: 'https://api.cue.invalid/api/pod/abcdefgh12/cover.jpg?v=1&x=2', feedUrl: 'https://api.cue.invalid/api/pod/abcdefgh12/feed.xml',
  updatedAt: new Date('2026-11-20T10:00:00Z'),
};
const ep = (n: number, extra: Partial<FeedEpisode> = {}): FeedEpisode => ({
  guid: `00000000-0000-4000-8000-00000000000${n}`, title: `Episode ${n} & more`, notes: 'First line\nsecond line\n\nNew <para>', season: 1, episode: n,
  publishedAt: new Date(Date.UTC(2026, 10, n)), enclosureUrl: `https://api.cue.invalid/api/pod/abcdefgh12/e/x${n}.mp3`,
  type: 'audio/mpeg', sizeBytes: 1234567 + n, durationSec: 1800.4, transcripts: [], ...extra,
});
const episodes = [
  ep(1),
  ep(2, { chaptersUrl: 'https://api.cue.invalid/api/pod/abcdefgh12/e/x2/chapters.json', transcripts: [{ url: 'https://api.cue.invalid/t.vtt', type: 'text/vtt', language: 'en' }, { url: 'https://api.cue.invalid/t.srt', type: 'application/x-subrip' }], explicit: true, notes: '<p>Links: <a href="https://x.invalid/?a=1&b=2" onclick="evil()">here</a><script>alert(1)</script></p>' }),
];
const xml = buildFeed(show, episodes);

// 1. Structure and Apple's required tags.
check(feedProblems(xml).length === 0, 'feed passes the Apple structure check', feedProblems(xml));
check(wellFormed(xml) === null, 'feed is well-formed XML', wellFormed(xml));
check(wellFormed('<a><b></a></b>') !== null && wellFormed('<a>x & y</a>') !== null && wellFormed('<a t="1 & 2"/>') !== null, 'the XML checker itself catches broken XML');
for (const [k, v] of Object.entries(NS)) check(xml.includes(`xmlns:${k}="${v}"`), `namespace ${k} declared`);
check(xml.includes('<rss version="2.0"'), 'RSS 2.0');
check(xml.includes('<podcast:guid>917393e3-1b1e-5cef-ace4-edaa54e1f810</podcast:guid>'), 'podcast:guid');
check(xml.includes('<podcast:locked owner="owner@cue.invalid">yes</podcast:locked>'), 'podcast:locked with owner');
check(xml.includes('<itunes:owner><itunes:name>Owner</itunes:name><itunes:email>owner@cue.invalid</itunes:email></itunes:owner>'), 'itunes:owner');
check(xml.includes('<itunes:category text="Society &amp; Culture"><itunes:category text="Documentary"/></itunes:category>'), 'category nested, & escaped');
check(xml.includes('<itunes:explicit>false</itunes:explicit>'), 'channel explicit false');
check(xml.includes('<itunes:type>episodic</itunes:type>'), 'itunes:type');
check(xml.includes('<atom:link href="https://api.cue.invalid/api/pod/abcdefgh12/feed.xml" rel="self" type="application/rss+xml"/>'), 'atom self link');

// 2. Escaping.
check(xml.includes('<title>Tom &amp; Jerry&apos;s &quot;Show&quot; &lt;live&gt;</title>'), 'title escaped');
check(xml.includes('<itunes:image href="https://api.cue.invalid/api/pod/abcdefgh12/cover.jpg?v=1&amp;x=2"/>'), 'attribute & escaped');
check(!xml.includes('<script>') && !xml.includes('onclick'), 'notes: script and event attributes removed');
check(xml.includes('&lt;a href=&quot;https://x.invalid/?a=1&amp;amp;b=2&quot;&gt;here&lt;/a&gt;'), 'notes HTML kept as escaped text with the link');
check(escapeXml('a\u0000b\u0008c￾d') === 'abcd', 'invalid XML characters removed');
check(escapeXml('🎙 mic') === '🎙 mic', 'emoji pairs kept in user text');

// 3. Items: order, enclosure, numbers, chapters, transcripts.
const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
const [newest = '', oldest = ''] = items;
check(items.length === 2 && newest.includes('Episode 2'), 'newest episode first');
check(oldest.includes('<enclosure url="https://api.cue.invalid/api/pod/abcdefgh12/e/x1.mp3" length="1234568" type="audio/mpeg"/>'), 'enclosure url, length, type');
check(oldest.includes('<itunes:duration>1800</itunes:duration>'), 'duration in whole seconds');
check(oldest.includes('<pubDate>Sun, 01 Nov 2026 00:00:00 GMT</pubDate>'), 'RFC 2822 pubDate');
check(oldest.includes('<guid isPermaLink="false">00000000-0000-4000-8000-000000000001</guid>'), 'item guid not a permalink');
check(oldest.includes('<itunes:season>1</itunes:season>') && oldest.includes('<itunes:episode>1</itunes:episode>'), 'season and episode');
check(!oldest.includes('itunes:explicit') && newest.includes('<itunes:explicit>true</itunes:explicit>'), 'episode explicit only when set');
check(newest.includes('<podcast:chapters url="https://api.cue.invalid/api/pod/abcdefgh12/e/x2/chapters.json" type="application/json+chapters"/>'), 'podcast:chapters');
check(newest.includes('<podcast:transcript url="https://api.cue.invalid/t.vtt" type="text/vtt" language="en"/>') && newest.includes('type="application/x-subrip"'), 'podcast:transcript VTT and SRT');
check(!oldest.includes('podcast:chapters') && !oldest.includes('podcast:transcript'), 'no chapters or transcript tags when absent');

// 4. The structure check finds real problems.
const broken = buildFeed({ ...show, coverUrl: undefined, ownerEmail: undefined, category: '' }, [ep(3, { sizeBytes: 0, type: 'audio/webm' }), ep(3)]);
const probs = feedProblems(broken);
for (const p of ['channel: missing <itunes:image>', 'channel: missing <itunes:category>', 'channel: missing <itunes:owner>', 'item 1: enclosure length must be the file size in bytes', 'item 1: enclosure type audio/webm is not one Apple plays', 'two items share a guid']) check(probs.includes(p), `structure check finds: ${p}`, probs);
check(feedProblems(buildFeed(show, [])).length === 0, 'a feed with no episodes yet is still well-structured');

// 5. Show notes.
check(notesHtml('One\n\nTwo & three\nfour') === '<p>One</p><p>Two &amp; three<br/>four</p>', 'plain notes become paragraphs');
check(sanitizeNotesHtml('<p class="x">Hi <img src=x onerror=1><a href="javascript:alert(1)">x</a> <b>b</b></p>') === '<p>Hi <a>x</a> <b>b</b></p>', 'html notes: only allowed tags, no js links');
check(sanitizeNotesHtml('<a href=\'https://a.invalid/?q="x"\'>q</a>') === '<a href="https://a.invalid/?q=&quot;x&quot;">q</a>', 'link address quoted safely');
check(notesPlain('<p>A &amp; B</p><ul><li>one</li><li>two</li></ul>') === 'A & B\none\ntwo', 'plain text of html notes');

// 6. Readiness and categories.
const ready = { title: 'T', author: 'A', description: 'D', hasCover: true, category: 'Arts', language: 'en', ownerEmail: 'o@cue.invalid', liveEpisodes: 1 };
check(readiness(ready).length === 0, 'complete show is ready');
check(readiness({ ...ready, hasCover: false, ownerEmail: undefined, liveEpisodes: 0 }).map((m) => m.field).join() === 'cover,ownerEmail,episodes', 'readiness lists what is missing');
check(validCategory('Arts', 'Books') && !validCategory('Arts', 'Golf') && !validCategory('toString') && !validCategory('Made up'), 'Apple category list');

// 7. Words to transcript cues.
const words = [
  { start: 0, end: 0.4, text: 'Hello', speaker: 'S1' }, { start: 0.5, end: 0.9, text: 'there.', speaker: 'S1' },
  { start: 1.0, end: 1.4, text: 'Hi', speaker: 'S2' }, { start: 4.0, end: 4.3, text: 'later', speaker: 'S2' }, { start: 5, end: 4, text: 'bad' },
];
const cues = wordsToCues(words, new Map([['S1', 'Ana']]));
check(cues.length === 3 && cues[0].text === 'Hello there.' && cues[0].speaker === 'Ana' && cues[1].speaker === 'S2' && cues[2].text === 'later', 'cues split at speaker change and pause, broken words skipped', cues);

process.stdout.write(`\npodcast-feed: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
