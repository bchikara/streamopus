import { defaultPolicy, openSafe, type FetchPolicy } from './urlImport/safeFetch';

/**
 * The page behind a link pasted in studio chat, fetched for its preview card.
 * Goes through the import downloader's guard (urlImport/safeFetch.ts): http(s)
 * on 80/443 only, every hop and redirect resolved to a public address and the
 * connection pinned to it. Before the security review of 2026-11-25 this was a
 * plain axios GET, so a chat message could make the server read internal
 * pages (cloud metadata, admin panels) and echo their titles back to the room.
 */

export const PREVIEW_MAX_BYTES = 512 * 1024;

export const previewPolicy = (): FetchPolicy => ({
  ...defaultPolicy(PREVIEW_MAX_BYTES, false),
  answerTimeoutMs: 10_000,
  idleTimeoutMs: 10_000,
  totalTimeoutMs: 15_000,
});

/** The HTML of the page (first 512 KB), or null when it is not a reachable public HTML page. */
export async function fetchPreviewHtml(url: string, policy: FetchPolicy = previewPolicy()): Promise<string | null> {
  const ctl = new AbortController();
  const whole = setTimeout(() => ctl.abort(), policy.totalTimeoutMs);
  try {
    const { res } = await openSafe(url, policy, ctl.signal);
    if (!/^(text\/html|application\/xhtml\+xml)/i.test(String(res.headers['content-type'] ?? ''))) { res.destroy(); return null; }
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of res) {
      const b = chunk as Buffer;
      chunks.push(b);
      bytes += b.length;
      if (bytes >= policy.maxBytes) { res.destroy(); break; }
    }
    return Buffer.concat(chunks).subarray(0, policy.maxBytes).toString('utf8');
  } catch {
    return null;
  } finally {
    clearTimeout(whole);
  }
}
