/**
 * What an Idempotency-Key record may keep of an answer (middleware/idempotency.ts).
 * A secret shown once (a webhook signing secret, any future key material)
 * must never sit in the replay store, which lives 24 hours in Mongo. Two
 * layers, both pure:
 *
 * 1. Per route, the answer's secret fields (V1Route.secretFields) are
 *    replaced before saving: `secret: null`, `secret_shown: false` and a
 *    plain note saying it was shown once and can be rolled. A replay returns
 *    that object, so a retried create still gets the same resource id.
 * 2. Whatever the route declares, any string that looks like a Cue secret
 *    (whsec_..., cue_live_...) left in the body is masked, so a future route
 *    that forgets to declare its field still cannot store one.
 *
 * Pattern: Stripe returns a restricted key's secret only on the creating
 * response; a replayed request returns the object without it.
 */

export const SECRET_SHOWN_ONCE_NOTE = 'The secret was shown once, in the first answer to this request. Roll it to get a new one.';

/** Prefixes of every secret Cue hands out; a match is masked whatever field it is in. */
const SECRET_PATTERN = /(whsec_|cue_live_)[A-Za-z0-9_-]{8,}/g;

export const REDACTED = '[redacted]';

function redactFields(body: unknown, fields: readonly string[]): unknown {
  if (!fields.length || !body || typeof body !== 'object' || Array.isArray(body)) return body;
  const out: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  let hit = false;
  for (const f of fields) {
    if (f in out) { out[f] = null; hit = true; }
  }
  if (hit) { out.secret_shown = false; out.secret_note = SECRET_SHOWN_ONCE_NOTE; }
  return out;
}

/** The JSON text to keep for a replay: declared secret fields replaced, any secret-looking string masked. */
export function storableAnswer(body: unknown, secretFields: readonly string[] = []): string {
  const text = JSON.stringify(redactFields(body, secretFields) ?? {});
  return text.replace(SECRET_PATTERN, REDACTED);
}

/** True when a text still holds something that looks like a Cue secret (checks use it on the stored record). */
export const holdsSecret = (text: string): boolean => new RegExp(SECRET_PATTERN.source).test(text);
