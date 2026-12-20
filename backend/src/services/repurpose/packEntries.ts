import type { ZipEntry } from '../../utils/zipStore';

/** File names inside a take's download pack (pack.ts). Pure; checked by __checks__/repurpose-pack.check.ts. */

const FILE_OF: Readonly<Record<string, string>> = {
  'show-notes': 'show-notes.md', blog: 'blog-post.md', newsletter: 'newsletter.md', 'x-thread': 'x-thread.md', linkedin: 'linkedin.md',
};
const ORDER = Object.keys(FILE_OF);

/** Plain words for a file or folder name: letters, numbers, spaces and dashes, at most `max` characters. */
export function safeName(text: string, fallback: string, max = 60): string {
  const clean = text.normalize('NFKC').replace(/[^\p{L}\p{N} -]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return clean || fallback;
}

export interface PackDraft { kind: string; body: string }
export interface PackCard { text: string; width: number; height: number; png: Buffer }

/** The archive's files: drafts in a fixed order (empty ones left out), then cards under quote-cards/. */
export function packEntries(drafts: ReadonlyArray<PackDraft>, cards: ReadonlyArray<PackCard>): ZipEntry[] {
  const out: ZipEntry[] = [];
  const known = drafts.filter((d) => FILE_OF[d.kind] && d.body.trim()).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  for (const d of known) out.push({ name: FILE_OF[d.kind], data: Buffer.from(`${d.body.trim()}\n`, 'utf8') });
  cards.forEach((c, i) => {
    const words = safeName(c.text.split(/\s+/).slice(0, 6).join(' '), `quote ${i + 1}`, 48);
    out.push({ name: `quote-cards/${words} ${c.width}x${c.height}.png`, data: c.png });
  });
  return out;
}
