import { classify } from './classify';
import { looksLikeInjection, looksLinkish } from './linkish';

/**
 * The last check before autopilot posts anything in the creator's name with
 * no person looking. A whitelist, not a blacklist: plain ASCII letters,
 * spaces and , ' ! only, a full stop only at the very end, at most
 * AUTOPILOT_MAX_CHARS. That alone rules out digits and prices, @mentions,
 * emails, URLs, slashes and colons, and unicode lookalikes. Then nothing that
 * reads like a link even in words ("dot com", "d0t"), nothing that addresses
 * a reply writer, and the rules must read the reply itself as praise or
 * other. Any failure means the comment is skipped, never sent.
 */

export const AUTOPILOT_MAX_CHARS = 80;

export type GateResult = { ok: true } | { ok: false; why: string };

export function autopilotTextOk(text: string): GateResult {
  if (!text || text.length > AUTOPILOT_MAX_CHARS) return { ok: false, why: 'length' };
  if (!/^[A-Za-z ,'!.]+$/.test(text)) return { ok: false, why: 'characters' };
  if (text.slice(0, -1).includes('.')) return { ok: false, why: 'inner full stop' };
  if (looksLinkish(text, true)) return { ok: false, why: 'link-like' };
  if (looksLikeInjection(text)) return { ok: false, why: 'instruction-like' };
  const c = classify(text).category;
  if (c !== 'praise' && c !== 'other') return { ok: false, why: `reads as ${c}` };
  return { ok: true };
}
