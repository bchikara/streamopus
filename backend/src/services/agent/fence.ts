/**
 * Untrusted text never reaches the model as instructions (agent-untrusted-fence).
 * Transcripts, comments, guest names, titles, chat and social replies are
 * written by people other than the one running the agent, so every tool
 * puts them in `untrusted` and they reach the model inside one delimited
 * data block. Inside the block every "<" is written as \u003c, so no text
 * can close the block or open a tag of its own. The system prompt
 * (prompt.ts) says the block is data. Defence in depth only: what makes an
 * injection harmless is that nothing leaves Cue without the person's click
 * (confirm.ts), and the agent has no web fetch, free URL or email tool.
 *
 * The model's own words go back to people as plain text: plainText drops
 * images, turns links into their words and replaces bare addresses, so a
 * crafted answer cannot carry an exfiltration link or an auto-loading image.
 */

export const FENCE_OPEN = '<untrusted_data>';
export const FENCE_CLOSE = '</untrusted_data>';

/** JSON with "<" escaped: valid JSON, and the fence cannot be closed or a tag opened from inside. */
export function safeJson(value: unknown): string {
  return JSON.stringify(value ?? null).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

/** One tool answer for the model: the trusted part as JSON, untrusted strings inside the fence. */
export function renderToolResult(data: Record<string, unknown>, untrusted?: Record<string, unknown>): string {
  const head = safeJson(data);
  if (!untrusted || Object.keys(untrusted).length === 0) return head;
  return `${head}\n${FENCE_OPEN}\n${safeJson(untrusted)}\n${FENCE_CLOSE}`;
}

/** The person's own request, kept as their words; a pasted fence tag is neutralised so it cannot fake a data block. */
export function taskText(raw: string): string {
  return raw.replace(/<\/?untrusted_data>/gi, '').trim().slice(0, 2000);
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>()]+/gi;

/** The model's words as plain text for people: no images, links as their words, bare addresses removed. */
export function plainText(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]{1,200}>/g, '')
    .replace(URL_RE, '[link removed]')
    .trim()
    .slice(0, 4000);
}

/** Cuts a long untrusted string for a tool answer (titles, names, excerpts), keeping it readable. */
export function clipText(v: unknown, max: number): string {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
