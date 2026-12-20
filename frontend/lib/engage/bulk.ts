/**
 * Sending several drafted replies at once from the comment inbox (tracker
 * ux-bulk-quick-wins). Each reply still goes through the one-reply send
 * (POST /api/engage/comments/:id/send: plan check, hourly limit, the
 * exactly-once claim), one after another. Pure, checked by
 * lib/engage/__checks__/bulk.check.mjs.
 */

/** Same rule as inbox.ts canReply (kept here so the check runs without a bundler). */
const waiting = (status: string): boolean => status === 'new' || status === 'escalated';

export interface BulkComment { id: string; status: string; category: string; platform: string; author: string; draft?: { text: string } }

/** The reply that would go out: the text being edited in the pane, else the saved draft. */
export const replyText = (c: BulkComment, edited: Readonly<Record<string, string>>): string => (edited[c.id] ?? c.draft?.text ?? '').trim();

/** A comment a bulk send may answer: waiting for a reply, not spam or abuse, and with words to send. Never an empty reply. */
export function sendable(c: BulkComment, edited: Readonly<Record<string, string>>): boolean {
  return waiting(c.status) && c.category !== 'spam' && c.category !== 'abuse' && replyText(c, edited).length > 0;
}

/** "3 replies on YouTube and 2 on Instagram": what the review confirms before anything is sent. */
export function platformsLine(list: ReadonlyArray<{ platform: string }>, name: (p: string) => string): string {
  const counts = new Map<string, number>();
  for (const c of list) counts.set(c.platform, (counts.get(c.platform) ?? 0) + 1);
  const parts = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([p, n], i) => `${n}${i === 0 ? ` repl${n === 1 ? 'y' : 'ies'}` : ''} on ${name(p)}`);
  if (!parts.length) return '';
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
}

export type SendOutcome = { ok: true } | { ok: false; message: string; code?: string };
export type ItemResult = { id: string; author: string; state: 'sent' | 'failed' | 'not-sent'; message?: string };

/**
 * A refusal that would refuse every reply after it too: the platform's daily
 * quota, Cue's hourly limit or the plan (no code from the limiter or plan
 * gate), or no connection. Per-comment problems (already sent, gone, comments
 * off) do not stop the rest.
 */
export const stopsTheRest = (r: SendOutcome): boolean => !r.ok && (!r.code || r.code === 'quota' || r.code === 'read-only');

/** Sends one after another, reporting each as it lands; after a stopping refusal the rest are marked not sent. */
export async function sendAll(
  items: ReadonlyArray<{ id: string; author: string; text: string }>,
  send: (id: string, text: string) => Promise<SendOutcome>,
  onEach: (r: ItemResult) => void,
): Promise<ItemResult[]> {
  const out: ItemResult[] = [];
  let stop: string | null = null;
  for (const it of items) {
    let r: ItemResult;
    if (stop !== null || !it.text.trim()) {
      r = { id: it.id, author: it.author, state: 'not-sent', message: stop ?? 'No reply written.' };
    } else {
      const s = await send(it.id, it.text);
      r = s.ok ? { id: it.id, author: it.author, state: 'sent' } : { id: it.id, author: it.author, state: 'failed', message: s.message };
      if (stopsTheRest(s)) stop = s.ok ? null : `Not sent: ${s.message}`;
    }
    out.push(r);
    onEach(r);
  }
  return out;
}

/** "Sent 12 of 14." with what stopped the rest. */
export function resultLine(results: ReadonlyArray<ItemResult>): string {
  const sent = results.filter((r) => r.state === 'sent').length;
  return `Sent ${sent} of ${results.length}.`;
}
