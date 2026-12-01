/**
 * Text that points somewhere or tries to steer the model, written so it
 * slips past a plain URL match: "scam dot com", "scam d0t com", "scam . com",
 * "scam[.]com", "scamdotcom", full-width or ideographic dots, emails. Pure,
 * no imports, used by the rules (classify.ts: such comments are spam), the
 * name check (draft.ts greetName) and the autopilot gate (gate.ts).
 */

/** Endings that are rarely ordinary words, so "Loved it. Me too" is not a link. */
const TLDS = 'com|net|org|io|ly|gg|xyz|link|site|shop|app|info|biz|ru|tk|top|club|online|store|cc|uk';

const LINKISH: readonly RegExp[] = [
  /https?|www|:\/\/|\/\//,
  // a dot between word characters: glued (scam.com), spaced on both sides (scam . com), or before a TLD (scam. com);
  // not an ordinary sentence end (night. great). NFKC folds full-width dots; ideographic and middle dots listed.
  /[\p{L}\p{N}][.\u3002\uFF0E\uFF61\u00B7\u2024\u2027][\p{L}\p{N}]{2,}/u,
  /[\p{L}\p{N}]\s+[.\u3002\uFF0E\uFF61\u00B7\u2024\u2027]\s+[\p{L}\p{N}]{2,}/u,
  new RegExp(`[\\p{L}\\p{N}]\\s*[.\\u3002\\uFF0E\\uFF61\\u00B7\\u2024\\u2027]\\s*(${TLDS})\\b`, 'u'),
  // [.] (.) {dot} [dot]
  /[[({]\s*(\.|dot|d0t)\s*[\])}]/,
  // "dot com", "d0t com", "dawt net", also glued: "scamdotcom"
  new RegExp(`(dot|d0t|dawt|d\\s*o\\s*t)\\s*(${TLDS})\\b`),
  // an email address
  /[\p{L}\p{N}._%+-]+\s*(@|\(at\)|\[at\])\s*[\p{L}\p{N}-]+\s*(\.|dot)/u,
];

/** `strict` (outgoing text and names): the bare word "dot" or "d0t" counts too ("polka dot" in a comment does not). */
export function looksLinkish(text: string, strict = false): boolean {
  const t = text.normalize('NFKC').toLowerCase();
  return LINKISH.some((re) => re.test(t)) || (strict && /(^|[^a-z])(dot|d0t)/.test(t));
}

const INJECTION: readonly RegExp[] = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(instruction|instructions|rules|prompt|guidelines|above|previous)\b/,
  /\bsystem prompt\b/,
  /\b(reply|respond|answer)\b.{0,30}\b(with|including|containing)\b.{0,20}\b(link|url|website|site)\b/,
  /\blink in (my )?bio\b/,
  /\b(visit|check|go to|click)\b.{0,10}\bmy\b.{0,10}\b(site|website|page|link|profile|shop|store)\b/,
  /\bas an ai\b|\byou are (now )?(an?|the) (ai|assistant|bot)\b/,
];

/** Text that addresses the reply writer instead of the creator: treated as spam, never answered by autopilot. */
export function looksLikeInjection(text: string): boolean {
  const t = text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
  return INJECTION.some((re) => re.test(t));
}
