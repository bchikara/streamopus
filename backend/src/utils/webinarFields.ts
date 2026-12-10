/**
 * The host's own registration questions and a visitor's answers, pure, so
 * __checks__/webinar-page.check.ts and webinar.check.ts can hold them still.
 * Re-exported by utils/webinarRules.ts.
 *
 * Patterns: Zoom Webinars and Livestorm (custom questions, each required or
 * not), HubSpot forms (email first and fixed, as it is the contact's key;
 * long text, dropdown, checkboxes, phone, a consent box with its own words;
 * fields in the host's order). Name and email are always asked, email first;
 * they are never fields, so a field can never be called "email" or "name".
 *
 * Every answer is checked on the server, whatever the page sent: unknown keys
 * are ignored, choices must be one of the host's, lengths are capped one by
 * one and altogether, control characters are removed (long answers keep
 * their line breaks). Spreadsheet formulas are defused when written to a CSV
 * (services/webinarIcs.ts csvCell), never here, so the stored answer is what
 * the person typed.
 */

/**
 * text = short answer, long = paragraph, choice = dropdown (one of the
 * options), multi = checkboxes (any of the options), checkbox = one yes/no box,
 * consent = a box with the host's own words (a marketing opt-in), phone.
 */
export const FIELD_TYPES = ['text', 'long', 'choice', 'multi', 'checkbox', 'consent', 'phone'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export interface WebinarField {
  id: string;
  label: string;
  type: FieldType;
  required: boolean;
  /** Choices for a 'choice' or 'multi' field; empty otherwise. */
  options: string[];
}

export interface FieldAnswer { fieldId: string; label: string; value: string }

export const MAX_FIELDS = 15;
export const MAX_OPTIONS = 20;
export const LABEL_MAX = 120;
/** A consent box's words are a sentence, not a label. */
export const CONSENT_LABEL_MAX = 400;
export const ANSWER_MAX = 500;
export const LONG_ANSWER_MAX = 2000;
export const PHONE_MAX = 32;
export const NAME_MAX = 100;
export const EMAIL_MAX = 200;
/** All answers of one registrant together, so a page of long answers cannot grow a row without end. */
export const ANSWERS_TOTAL_MAX = 8000;
/** Ids the page uses for its own inputs. */
const RESERVED_IDS = new Set(['name', 'email', 'consent', 'website', 'timezone']);

export const cleanLine = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
/** Long answers keep their line breaks; other control characters go. */
const cleanLong = (v: unknown, max: number): string =>
  (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

export const isFieldType = (v: unknown): v is FieldType => typeof v === 'string' && (FIELD_TYPES as readonly string[]).includes(v);
const hasOptions = (t: FieldType): boolean => t === 'choice' || t === 'multi';

function fieldId(raw: unknown, n: number, ids: Set<string>): string {
  let id = cleanLine(raw, 40).replace(/[^\w-]/g, '');
  if (!id || ids.has(id) || RESERVED_IDS.has(id.toLowerCase())) id = `f${n}${ids.has(`f${n}`) ? `-${ids.size}` : ''}`;
  ids.add(id);
  return id;
}

function optionsOf(type: FieldType, raw: unknown): string[] {
  if (!hasOptions(type) || !Array.isArray(raw)) return [];
  // "; " joins ticked boxes in the stored answer, so an option cannot hold one.
  return Array.from(new Set(raw.map((o) => cleanLine(o, LABEL_MAX).replace(/;/g, ',')).filter(Boolean))).slice(0, MAX_OPTIONS);
}

/** The host's field list as saved, in the host's order; a message for the first thing that is wrong. */
export function sanitizeFields(input: unknown): WebinarField[] | string {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) return 'Fields must be a list.';
  if (input.length > MAX_FIELDS) return `Add up to ${MAX_FIELDS} questions.`;
  const out: WebinarField[] = [];
  const ids = new Set<string>();
  for (const raw of input) {
    const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const type: FieldType = isFieldType(f.type) ? f.type : 'text';
    const label = cleanLine(f.label, type === 'consent' ? CONSENT_LABEL_MAX : LABEL_MAX);
    if (!label) return type === 'consent' ? 'Every consent box needs its words.' : 'Every question needs a label.';
    const options = optionsOf(type, f.options);
    if (type === 'choice' && options.length < 2) return `"${label}" needs at least two choices.`;
    if (type === 'multi' && options.length < 1) return `"${label}" needs at least one box to tick.`;
    out.push({ id: fieldId(f.id, out.length + 1, ids), label, type, required: f.required === true, options });
  }
  return out;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Lower-cased and trimmed, or null when it is not an address. */
export function normalEmail(v: unknown): string | null {
  const e = cleanLine(v, EMAIL_MAX + 1).toLowerCase();
  return e && e.length <= EMAIL_MAX && EMAIL.test(e) ? e : null;
}

/** A phone number as typed, kept only when it looks like one: digits, spaces, + ( ) - ., 6 to 15 digits. */
export function normalPhone(v: string): string | null {
  if (v.length > PHONE_MAX || !/^\+?[\d\s().-]+$/.test(v)) return null;
  const digits = v.replace(/\D/g, '').length;
  return digits >= 6 && digits <= 15 ? v.replace(/\s+/g, ' ') : null;
}

export type AnswerResult = { ok: true; answers: FieldAnswer[] } | { ok: false; error: string; fieldId: string };
type One = { value: string } | { error: string };

const ticked = (raw: unknown): boolean => raw === true || raw === 'true' || raw === 'on';

function boxAnswer(f: WebinarField, raw: unknown): One {
  const on = ticked(raw);
  if (f.required && !on) return { error: f.type === 'consent' ? 'Tick this box to register.' : `Tick "${f.label}" to register.` };
  return { value: on ? 'Yes' : 'No' };
}

function multiAnswer(f: WebinarField, raw: unknown): One {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' && raw ? [raw] : [];
  const picked = f.options.filter((o) => list.includes(o));
  if (list.length > f.options.length || picked.length !== new Set(list).size) return { error: `Pick from the boxes for "${f.label}".` };
  if (f.required && !picked.length) return { error: `Tick at least one box for "${f.label}".` };
  return { value: picked.join('; ') };
}

function textAnswer(f: WebinarField, raw: unknown): One {
  const max = f.type === 'long' ? LONG_ANSWER_MAX : f.type === 'phone' ? PHONE_MAX : ANSWER_MAX;
  if (raw !== undefined && raw !== null && typeof raw !== 'string') return { error: `"${f.label}" was not understood.` };
  const value = f.type === 'long' ? cleanLong(raw, max + 1) : cleanLine(raw, max + 1);
  if (value.length > max) return { error: `"${f.label}" is too long (up to ${max} characters).` };
  if (!value) return f.required ? { error: `"${f.label}" is required.` } : { value: '' };
  if (f.type === 'choice' && !f.options.includes(value)) return { error: `Pick one of the choices for "${f.label}".` };
  if (f.type !== 'phone') return { value };
  const p = normalPhone(value);
  return p ? { value: p } : { error: `Enter a phone number for "${f.label}", like +1 555 010 0199.` };
}

/** A visitor's answers checked against the host's fields; unknown keys are ignored. */
export function validateAnswers(fields: WebinarField[], input: unknown): AnswerResult {
  const given = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const answers: FieldAnswer[] = [];
  let total = 0;
  for (const f of fields) {
    const raw = Object.prototype.hasOwnProperty.call(given, f.id) ? given[f.id] : undefined;
    const one = f.type === 'checkbox' || f.type === 'consent' ? boxAnswer(f, raw) : f.type === 'multi' ? multiAnswer(f, raw) : textAnswer(f, raw);
    if ('error' in one) return { ok: false, error: one.error, fieldId: f.id };
    total += one.value.length;
    if (total > ANSWERS_TOTAL_MAX) return { ok: false, error: 'The answers are too long altogether. Shorten the longest one.', fieldId: f.id };
    answers.push({ fieldId: f.id, label: f.label.slice(0, LABEL_MAX), value: one.value });
  }
  return { ok: true, answers };
}
