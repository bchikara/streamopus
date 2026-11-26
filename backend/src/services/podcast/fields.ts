import { LANGUAGE_TAG, validCategory } from './categories';

/**
 * What a podcast or episode body may set, checked field by field. Each
 * function answers the fields to write, or the reason in plain words. Only
 * fields present in the body are returned (PATCH writes just those). Pure.
 */

export interface PodcastFields {
  title?: string; author?: string; description?: string; category?: string; subcategory?: string; language?: string;
  explicit?: boolean; ownerName?: string; ownerEmail?: string; type?: 'episodic' | 'serial'; website?: string; locked?: boolean;
}

const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,255}\.[a-z]{2,}$/i;
const has = (b: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined;

function text(b: Record<string, unknown>, k: string, max: number, label: string): string | { error: string } | undefined {
  if (!has(b, k)) return undefined;
  const v = b[k];
  if (typeof v !== 'string') return { error: `${label} must be text.` };
  const t = v.trim();
  return t.length > max ? { error: `${label} is too long (at most ${max} characters).` } : t;
}

type Result<T> = T | string;
const isErr = (v: unknown): v is { error: string } => typeof v === 'object' && v !== null && 'error' in v;

function texts(b: Record<string, unknown>, out: PodcastFields): string | null {
  const specs: Array<[keyof PodcastFields, number, string]> = [['title', 255, 'The title'], ['author', 255, 'The author'], ['description', 4000, 'The description'], ['ownerName', 255, 'The owner name']];
  for (const [k, max, label] of specs) {
    const v = text(b, k, max, label);
    if (isErr(v)) return v.error;
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  if (out.title === '') return 'Add a title.';
  return null;
}

function contact(b: Record<string, unknown>, out: PodcastFields): string | null {
  const email = text(b, 'ownerEmail', 320, 'The owner email');
  if (isErr(email)) return email.error;
  if (email !== undefined) {
    if (email && !EMAIL.test(email)) return 'The owner email does not look like an email address.';
    out.ownerEmail = email;
  }
  const site = text(b, 'website', 2000, 'The website');
  if (isErr(site)) return site.error;
  if (site !== undefined) {
    if (site && !/^https?:\/\/[^\s<>"]+$/i.test(site)) return 'The website must start with https://';
    out.website = site;
  }
  return null;
}

function choices(b: Record<string, unknown>, out: PodcastFields): string | null {
  if (has(b, 'category') || has(b, 'subcategory')) {
    const category = typeof b.category === 'string' ? b.category : '';
    const sub = typeof b.subcategory === 'string' && b.subcategory ? b.subcategory : undefined;
    if (category && !validCategory(category, sub)) return 'Pick a category from the list.';
    out.category = category;
    out.subcategory = category ? sub ?? '' : '';
  }
  if (has(b, 'language')) {
    if (typeof b.language !== 'string' || !LANGUAGE_TAG.test(b.language)) return 'Pick a language.';
    out.language = b.language.toLowerCase();
  }
  if (has(b, 'type')) {
    if (b.type !== 'episodic' && b.type !== 'serial') return 'The type is episodic or serial.';
    out.type = b.type;
  }
  for (const k of ['explicit', 'locked'] as const) {
    if (!has(b, k)) continue;
    if (typeof b[k] !== 'boolean') return `${k} must be true or false.`;
    out[k] = b[k] as boolean;
  }
  return null;
}

/** The podcast fields of a body; `creating` needs a title. */
export function podcastFields(body: unknown, creating: boolean): Result<PodcastFields> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const out: PodcastFields = {};
  const problem = texts(b, out) ?? contact(b, out) ?? choices(b, out);
  if (problem) return problem;
  if (creating && !out.title) return 'Add a title.';
  return out;
}

export interface EpisodeFields { title?: string; notes?: string; season?: number | null; episode?: number | null; explicit?: boolean | null }

function positive(b: Record<string, unknown>, k: 'season' | 'episode'): number | null | undefined | { error: string } {
  if (!has(b, k)) return undefined;
  const v = b[k];
  if (v === null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 100000 ? n : { error: `The ${k} number must be a whole number from 1.` };
}

/** The episode fields of a body; `creating` needs a title. */
export function episodeFields(body: unknown, creating: boolean): Result<EpisodeFields> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const out: EpisodeFields = {};
  const title = text(b, 'title', 255, 'The title');
  if (isErr(title)) return title.error;
  if (title !== undefined) out.title = title;
  if ((creating || title !== undefined) && !out.title) return 'Add a title.';
  const notes = text(b, 'notes', 20000, 'The show notes');
  if (isErr(notes)) return notes.error;
  if (notes !== undefined) out.notes = notes;
  for (const k of ['season', 'episode'] as const) {
    const n = positive(b, k);
    if (isErr(n)) return n.error;
    if (n !== undefined) out[k] = n;
  }
  if (has(b, 'explicit')) {
    if (b.explicit !== null && typeof b.explicit !== 'boolean') return 'explicit must be true, false or empty.';
    out.explicit = b.explicit as boolean | null;
  }
  return out;
}
