/**
 * The person's own changes to a post Ask Cue prepared, sent with their
 * Approve click (agent-panel-ui: review and edit before it is scheduled, as
 * Riverside's Marketer and Notion AI let you change the draft before
 * accepting). Only the person's click carries them, never the model, so the
 * prepared call's hash still proves what the model asked for; the edits are
 * applied on top. Kept narrow on purpose: only `posts_schedule`, only the
 * words of fields the draft already has (title, description, caption,
 * commentary, text) and, for YouTube, the privacy. Anything else is refused,
 * so an edit can never change the account, the clip or the time.
 */

export const EDITABLE_TEXT = ['title', 'description', 'caption', 'commentary', 'text'] as const;
export const YOUTUBE_PRIVACY = ['private', 'unlisted', 'public'] as const;
const MAX_TEXT = 5000;

type Fields = Record<string, unknown>;
export interface EditableCall { tool: string; preview: Record<string, unknown>; call: { body: Record<string, unknown> } }
export type EditResult = { ok: true; body: Record<string, unknown>; preview: Record<string, unknown>; changed: boolean } | { ok: false; message: string };

const isObj = (v: unknown): v is Fields => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Checks the edits against the prepared draft; returns the new fields or why not. */
function checkedFields(platform: string, current: Fields, edits: Fields): { fields: Fields } | { message: string } {
  const next: Fields = { ...current };
  for (const [key, value] of Object.entries(edits)) {
    if (key === 'privacy') {
      if (platform !== 'youtube') return { message: 'Only a YouTube post has a privacy to change here.' };
      if (!YOUTUBE_PRIVACY.includes(value as (typeof YOUTUBE_PRIVACY)[number])) return { message: 'Privacy must be private, unlisted or public.' };
      next.privacy = value;
      continue;
    }
    if (!(EDITABLE_TEXT as readonly string[]).includes(key) || typeof current[key] !== 'string') return { message: `"${key}" cannot be changed here.` };
    if (typeof value !== 'string' || value.length > MAX_TEXT) return { message: `"${key}" must be text under ${MAX_TEXT} characters.` };
    next[key] = value.replace(/[<>]/g, '');
  }
  return { fields: next };
}

/** Applies the person's edits to a prepared post. No edits (undefined or {}) keeps the call as prepared. */
export function applyApprovalEdits(c: EditableCall, edits: unknown): EditResult {
  if (edits === undefined || edits === null || (isObj(edits) && Object.keys(edits).length === 0)) return { ok: true, body: c.call.body, preview: c.preview, changed: false };
  if (!isObj(edits)) return { ok: false, message: 'Edits must be a list of fields.' };
  if (c.tool !== 'posts_schedule') return { ok: false, message: 'This action cannot be edited. Decline it and ask again.' };
  const platform = typeof c.preview.platform === 'string' ? c.preview.platform : '';
  const targets = Array.isArray(c.call.body.targets) ? c.call.body.targets : [];
  const target = targets[0];
  if (!platform || targets.length !== 1 || !isObj(target) || !isObj(target[platform])) return { ok: false, message: 'This post cannot be edited.' };
  const out = checkedFields(platform, target[platform] as Fields, edits);
  if ('message' in out) return { ok: false, message: out.message };
  return {
    ok: true,
    body: { ...c.call.body, targets: [{ ...target, [platform]: out.fields }] },
    preview: { ...c.preview, fields: out.fields, edited: true },
    changed: true,
  };
}
