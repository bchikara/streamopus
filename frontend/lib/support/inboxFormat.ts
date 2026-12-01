/**
 * Words for the staff inbox (components/tape/support): SLA chips, waiting
 * times, saved replies and audit lines. Pure; checked by
 * lib/support/__checks__/inbox-format.check.mjs.
 */

export type Sla = 'none' | 'ok' | 'soon' | 'breached';

function span(ms: number): string {
  const min = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} d`;
}

/** Plain's chip: "Due in 3 h", "Overdue 2 h"; nothing once answered. */
export function slaLabel(sla: Sla, dueAt: string | null, now: number): string | null {
  if (sla === 'none' || !dueAt) return null;
  const left = Date.parse(dueAt) - now;
  return left <= 0 ? `Overdue ${span(left)}` : `Due in ${span(left)}`;
}

/** "Waiting 3 h" for the row, from the first unanswered message. */
export function waitingLabel(waitingSince: string | null, now: number): string | null {
  return waitingSince ? `Waiting ${span(now - Date.parse(waitingSince))}` : null;
}

/** Short time for a message: today "14:05", else "30 Nov". */
export function shortTime(iso: string, now: number): string {
  const d = new Date(iso);
  const today = new Date(now);
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export interface SavedReply { id: string; label: string; body: string }

/**
 * Saved replies for the composer (Intercom macros, Help Scout saved replies).
 * {name} becomes the person's first name. Guide links point at the
 * help-how-to-connect pages (/help/connect/<id>). Edit here; no database.
 */
export const SAVED_REPLIES: readonly SavedReply[] = [
  { id: 'camera-permission', label: 'Camera or mic blocked', body: 'Hi {name}, it looks like your browser is blocking the camera or microphone. Click the lock or camera icon at the left of the address bar, set Camera and Microphone to Allow, then reload the page. On a Mac, also check System Settings > Privacy & Security > Camera and Microphone.' },
  { id: 'other-browser', label: 'Try Chrome', body: 'Hi {name}, thanks for the details. Could you try joining again in the latest Chrome or Edge? Some browser extensions and older versions block the camera or the connection. Your link stays the same.' },
  { id: 'network', label: 'Slow or blocked network', body: 'Hi {name}, your upload speed looks low, which can freeze video. If you can, move closer to the router or plug in a cable, and close other uploads or video calls. Work and school networks sometimes block live video; a phone hotspot is a quick test.' },
  { id: 'join-phone', label: 'Join from a phone', body: 'Hi {name}, you can join from your phone with the same link. Here is a step-by-step guide: {origin}/help/connect/join-phone' },
  { id: 'stream-setup', label: 'Streaming setup guide', body: 'Hi {name}, here is the step-by-step guide for connecting a stream destination: {origin}/help/connect/stream-custom. If the platform is listed there (YouTube, Twitch, LinkedIn...), use that guide instead.' },
  { id: 'known-issue', label: 'Known issue', body: 'Hi {name}, thanks for telling us. This is a known problem on our side and we are working on it. You can follow along at {origin}/status. We will write here once it is fixed.' },
  { id: 'solved', label: 'Glad it works', body: 'Glad that worked, {name}! I will mark this as solved. Write here any time if something else comes up.' },
];

export function fillReply(body: string, personName: string, origin: string): string {
  const first = personName.trim().split(/\s+/)[0] || 'there';
  const name = first === 'Someone' || first === 'Deleted' ? 'there' : first;
  return body.replace(/\{name\}/g, name).replace(/\{origin\}/g, origin.replace(/\/+$/, ''));
}

const ACTION_WORDS: Record<string, string> = {
  view: 'opened', reply: 'replied', note: 'added a note', assign: 'assigned', status: 'changed status',
  notice: 'posted a status notice', 'key-view': 'read with the support key', 'key-reply': 'replied with the support key', inbound: 'reply arrived by email',
};

/** One audit line in words: "Ana opened", "Ana assigned to Ben", "reply arrived by email". */
export function auditWords(action: string, detail: string | undefined, nameOf: (id: string) => string): string {
  if (action === 'assign' && detail) {
    if (detail === 'unassigned') return 'unassigned';
    const m = detail.match(/^assigned:([a-f0-9]{24})/i);
    return m ? `assigned to ${nameOf(m[1])}${detail.includes('on reply') ? ' (on reply)' : ''}` : 'assigned';
  }
  if (action === 'status' && detail) return detail === 'closed' ? 'closed' : 'reopened';
  if (action === 'reply' && detail === 'closed') return 'replied and closed';
  return ACTION_WORDS[action] ?? action;
}
