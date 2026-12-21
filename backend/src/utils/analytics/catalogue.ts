/**
 * The product-analytics event catalogue (docs/ANALYTICS.md). Every event Cue
 * can send is listed here with its properties; anything else is refused.
 *
 * No personal data by construction: the person is identified only by their
 * account id (sent as the event's distinct id, never as a property), and a
 * property can only be a number, a boolean or one of a fixed list of words.
 * There is no free-text property type, so no name, email, title, transcript
 * or link can be sent. scripts/run-checks.mjs checks the catalogue and every
 * track() call against it (services/analytics/__checks__).
 *
 * `from` says who may send it: 'server' events are sent by the API where the
 * work is saved; 'client' events are the only ones the browser may post to
 * POST /api/analytics/events.
 */

export type PropSpec = 'number' | 'boolean' | readonly string[];

export interface EventSpec {
  from: 'server' | 'client';
  props: Readonly<Record<string, PropSpec>>;
  about: string;
}

export const PLAN_IDS = ['free', 'trial', 'creator', 'pro', 'business'] as const;
export const INVITE_ROLES = ['guest', 'producer'] as const;

export const EVENTS = {
  signed_up: { from: 'server', props: { method: ['email', 'google', 'github'], via: ['direct', 'referral', 'badge', 'guest_end'] }, about: 'An account was made (email sign-up, Google or GitHub); via = how they arrived (first touch, services/growth/attribution.ts).' },
  studio_created: { from: 'server', props: {}, about: 'A show (UI "Studio") was made.' },
  recording_started: { from: 'server', props: { audio_only: 'boolean', rehearsal: 'boolean' }, about: 'The host pressed Record and the take started.' },
  recording_finished: { from: 'server', props: { minutes: 'number' }, about: 'A take finished assembling and is ready to edit (once per take).' },
  export_finished: { from: 'server', props: {}, about: 'An editor export finished.' },
  clip_rendered: { from: 'server', props: { formats: 'number' }, about: 'A clip file was made for the first time.' },
  post_published: { from: 'server', props: { platform: ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'], inbox: 'boolean' }, about: 'A social post reached the platform (inbox: TikTok drafts).' },
  went_live: { from: 'server', props: {}, about: 'A stream to a platform started.' },
  invite_sent: { from: 'server', props: { people: 'number', role: INVITE_ROLES }, about: 'Invites were emailed for a session.' },
  guest_joined: { from: 'server', props: {}, about: 'A guest joined a session for the first time (credited to the host).' },
  plan_changed: { from: 'server', props: { from: PLAN_IDS, to: PLAN_IDS, upgrade: 'boolean' }, about: 'The paid plan changed (upgrade, downgrade or back to Free).' },
  email_verified: { from: 'server', props: {}, about: 'The account proved its email address (the sign-up link, or a password reset link), once per account.' },
  media_added: { from: 'server', props: { video: 'boolean' }, about: 'A file was added as a take (upload, phone, link or cloud import; not AI avatar renders).' },
  post_scheduled: { from: 'server', props: { posts: 'number' }, about: 'Posts were made in the composer, the Publisher or the public API (scheduled or sent now; posts = how many).' },
  agent_task_run: { from: 'server', props: {}, about: 'An Ask Cue run finished and counted as a task (once per run).' },
  went_read_only: { from: 'server', props: { reason: ['trial_ended', 'plan_ended'] }, about: 'The account became read-only: its trial ended without paying, or a paid plan ended (once per time).' },
  app_opened: { from: 'client', props: {}, about: 'A signed-in creator opened the app (counted once per day; the retention signal).' },
  invite_link_copied: { from: 'client', props: { role: INVITE_ROLES }, about: 'The guest or producer link was copied to send by hand.' },
} as const satisfies Record<string, EventSpec>;

export type EventName = keyof typeof EVENTS;

type ValueOf<S> = S extends 'number' ? number : S extends 'boolean' ? boolean : S extends readonly (infer U)[] ? U : never;

export type EventProps<E extends EventName> = { -readonly [K in keyof (typeof EVENTS)[E]['props']]: ValueOf<(typeof EVENTS)[E]['props'][K]> };

/** The events the browser may send (POST /api/analytics/events). */
export type ClientEventName = { [E in EventName]: (typeof EVENTS)[E]['from'] extends 'client' ? E : never }[EventName];

/** Property keys that look like personal data. A catalogue key matching this fails the check. */
export const PII_KEY = /(e-?mail|name|phone|address|^ip$|_ip$|ip_|token|password|secret|text|transcript|title|caption|url|link|handle|message|note|comment|location|city|country|birth|age$|ssn|card)/i;

export const isEventName = (v: unknown): v is EventName => typeof v === 'string' && Object.prototype.hasOwnProperty.call(EVENTS, v);

export type Checked = { ok: true; event: EventName; props: Record<string, number | boolean | string> } | { ok: false; error: string };

function propError(key: string, spec: PropSpec | undefined, v: unknown): string | null {
  if (!spec) return `unknown property ${key}`;
  if (spec === 'number') return typeof v === 'number' && Number.isFinite(v) ? null : `${key} must be a number`;
  if (spec === 'boolean') return typeof v === 'boolean' ? null : `${key} must be true or false`;
  return typeof v === 'string' && spec.includes(v) ? null : `${key} must be one of ${spec.join(', ')}`;
}

/**
 * Checks one event against the catalogue: known name, allowed sender, every
 * property present with the right type, nothing extra.
 */
export function checkEvent(event: unknown, props: unknown, from: 'server' | 'client'): Checked {
  if (!isEventName(event)) return { ok: false, error: `unknown event ${String(event).slice(0, 60)}` };
  const spec: EventSpec = EVENTS[event];
  if (from === 'client' && spec.from !== 'client') return { ok: false, error: `${event} is sent by the server only` };
  const given = props == null ? {} : props;
  if (typeof given !== 'object' || Array.isArray(given)) return { ok: false, error: 'props must be an object' };
  const entries = Object.entries(given as Record<string, unknown>);
  for (const [k, v] of entries) {
    const err = propError(k, spec.props[k], v);
    if (err) return { ok: false, error: `${event}: ${err}` };
  }
  const missing = Object.keys(spec.props).find((k) => !(k in (given as object)));
  if (missing) return { ok: false, error: `${event}: ${missing} is missing` };
  return { ok: true, event, props: Object.fromEntries(entries) as Record<string, number | boolean | string> };
}

/** A UUID made from a key, so the same happening sent twice is stored once (PostHog dedupes on uuid). */
export function uuidFromHash(hex: string): string {
  const h = hex.padEnd(32, '0');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
