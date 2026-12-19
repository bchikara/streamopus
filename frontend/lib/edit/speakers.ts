/**
 * Speaker names a transcript's owner chose, kept beside the words: a word's
 * `speaker` stays the label speech-to-text (or the person's track) gave it,
 * so who-talks-when and the multitrack files still find their person, and
 * each entry here says what to show for a label ("Speaker 2" is "Dana") or
 * that it is the same person as another label (Descript's and Otter's
 * "merge speakers"). Pure; the server copy is backend utils/speakerNames.ts (keep the two the same).
 * Checked by lib/edit/__checks__/transcript-helpers.check.mjs.
 */

export interface SpeakerEntry { id: string; name?: string; sameAs?: string }
export interface SpeakerChange { id: string; name?: string | null; sameAs?: string | null }

export const MAX_SPEAKER_NAME_CHARS = 60;
/** A chain longer than the labels a take can have is a loop; stop there. */
const MAX_HOPS = 64;

const entryOf = (list: ReadonlyArray<SpeakerEntry>, id: string) => list.find((e) => e.id === id);

/** The label a label stands for after merges (itself when not merged). */
export function canonicalSpeaker(list: ReadonlyArray<SpeakerEntry>, id: string): string {
  let at = id;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const next = entryOf(list, at)?.sameAs;
    if (!next || next === at) return at;
    at = next;
  }
  return at;
}

/** What to show for a label: the chosen name of the person it stands for, else that label. */
export function speakerName(list: ReadonlyArray<SpeakerEntry>, id: string): string {
  const root = canonicalSpeaker(list, id);
  return entryOf(list, root)?.name || root;
}

/** Words with `speaker` shown as chosen (renamed, merged); the stored label is untouched in the input. */
export function namedWords<W extends { speaker?: string }>(words: ReadonlyArray<W>, list: ReadonlyArray<SpeakerEntry> | undefined): W[] {
  if (!list?.length) return [...words];
  const cache = new Map<string, string>();
  return words.map((w) => {
    if (!w.speaker) return w;
    let shown = cache.get(w.speaker);
    if (shown === undefined) { shown = speakerName(list, w.speaker); cache.set(w.speaker, shown); }
    return shown === w.speaker ? w : { ...w, speaker: shown };
  });
}

const cleanName = (raw: string) => raw.replace(/\s+/g, ' ').trim();

/** The change in a request body, or why it cannot be used. */
export function readSpeakerChange(body: unknown): SpeakerChange | string {
  const b = body as { id?: unknown; name?: unknown; sameAs?: unknown } | null;
  if (!b || typeof b.id !== 'string' || !b.id) return 'Say which speaker.';
  if (b.name !== undefined && b.name !== null && typeof b.name !== 'string') return 'A name is text.';
  if (b.sameAs !== undefined && b.sameAs !== null && typeof b.sameAs !== 'string') return 'Say who they are the same as.';
  if (b.name === undefined && b.sameAs === undefined) return 'Nothing to change.';
  return { id: b.id, ...(b.name !== undefined ? { name: b.name as string | null } : {}), ...(b.sameAs !== undefined ? { sameAs: b.sameAs as string | null } : {}) };
}

function setEntry(list: SpeakerEntry[], id: string, patch: Partial<SpeakerEntry>): SpeakerEntry[] {
  const was = entryOf(list, id) ?? { id };
  const next: SpeakerEntry = { ...was, ...patch };
  if (!next.name) delete next.name;
  if (!next.sameAs) delete next.sameAs;
  const rest = list.filter((e) => e.id !== id);
  return next.name || next.sameAs ? [...rest, next] : rest;
}

/**
 * Applies one change. `labels` are the speakers the words carry. A name of
 * null (or empty) goes back to the label; `sameAs` merges `id` into another
 * label's person (anyone merged into `id` follows), null splits it off again.
 */
export function applySpeakerChange(list: ReadonlyArray<SpeakerEntry>, labels: ReadonlySet<string>, change: SpeakerChange): SpeakerEntry[] | string {
  if (!labels.has(change.id)) return 'That speaker is not in this transcript.';
  let out = [...list];
  if (change.sameAs !== undefined) {
    if (change.sameAs === null) out = setEntry(out, change.id, { sameAs: undefined });
    else {
      if (!labels.has(change.sameAs)) return 'That speaker is not in this transcript.';
      const into = canonicalSpeaker(out, change.sameAs);
      if (into === change.id || canonicalSpeaker(out, change.id) === into) return 'They are already the same person.';
      out = setEntry(out, change.id, { sameAs: into });
      // Anyone already merged into `id` now points at the same person directly.
      for (const e of out) if (e.sameAs === change.id) out = setEntry(out, e.id, { sameAs: into });
    }
  }
  if (change.name !== undefined) {
    const name = change.name === null ? '' : cleanName(change.name);
    if (Array.from(name).length > MAX_SPEAKER_NAME_CHARS) return `A name can be up to ${MAX_SPEAKER_NAME_CHARS} characters.`;
    // A rename names the person: the label everyone merged into carries it.
    out = setEntry(out, canonicalSpeaker(out, change.id), { name: name || undefined });
  }
  return out;
}

/** A whole list sent back as it was (undo and redo), checked: known labels, names held to length, no loops; else why not. */
export function cleanSpeakerList(raw: unknown, labels: ReadonlySet<string>): SpeakerEntry[] | string {
  if (!Array.isArray(raw) || raw.length > labels.size) return 'The speakers are not readable.';
  const out: SpeakerEntry[] = [];
  for (const r of raw) {
    const e = r as { id?: unknown; name?: unknown; sameAs?: unknown } | null;
    if (!e || typeof e.id !== 'string' || !labels.has(e.id) || out.some((x) => x.id === e.id)) return 'The speakers are not readable.';
    const name = typeof e.name === 'string' ? cleanName(e.name) : '';
    if (Array.from(name).length > MAX_SPEAKER_NAME_CHARS) return `A name can be up to ${MAX_SPEAKER_NAME_CHARS} characters.`;
    const sameAs = typeof e.sameAs === 'string' && labels.has(e.sameAs) && e.sameAs !== e.id ? e.sameAs : undefined;
    if (name || sameAs) out.push({ id: e.id, ...(name ? { name } : {}), ...(sameAs ? { sameAs } : {}) });
  }
  for (const e of out) {
    let at: string | undefined = e.sameAs;
    for (let hop = 0; at && hop <= out.length; hop++) { if (at === e.id) return 'Two speakers cannot each be the other.'; at = out.find((x) => x.id === at)?.sameAs; }
  }
  return out;
}

/** The labels the words carry, in the order first heard. */
export function speakerLabels(words: ReadonlyArray<{ speaker?: string }>): string[] {
  const seen = new Set<string>();
  for (const w of words) if (w.speaker) seen.add(w.speaker);
  return [...seen];
}

/** Label -> name shown, for every label the words carry whose shown name differs (renames and merges, chains followed). */
export function speakerNameMap(words: ReadonlyArray<{ speaker?: string }>, list: ReadonlyArray<SpeakerEntry> | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!list?.length) return out;
  for (const label of speakerLabels(words)) {
    const shown = speakerName(list, label);
    if (shown !== label) out.set(label, shown);
  }
  return out;
}

/** Words ready to show: `speaker` as chosen, the stored label kept in `speakerId`. */
export function showSpeakers<W extends { speaker?: string; speakerId?: string }>(words: ReadonlyArray<W>, list: ReadonlyArray<SpeakerEntry> | undefined): W[] {
  const cache = new Map<string, string>();
  return words.map((w) => {
    const id = w.speakerId ?? w.speaker;
    if (!id) return w;
    let shown = cache.get(id);
    if (shown === undefined) { shown = list?.length ? speakerName(list, id) : id; cache.set(id, shown); }
    return { ...w, speaker: shown, speakerId: id };
  });
}

/** One speaker as a menu lists it: the stored label, the name shown, and the label it was merged into. */
export interface SpeakerView { id: string; name: string; sameAs?: string }

/** Every label in the words with its shown name, in the order first heard. */
export function speakerViews(words: ReadonlyArray<{ speaker?: string; speakerId?: string }>, list: ReadonlyArray<SpeakerEntry> | undefined): SpeakerView[] {
  const labels = speakerLabels(words.map((w) => ({ speaker: w.speakerId ?? w.speaker })));
  return labels.map((id) => {
    const root = canonicalSpeaker(list ?? [], id);
    return { id, name: speakerName(list ?? [], id), ...(root !== id ? { sameAs: root } : {}) };
  });
}

/** Filler ranges ([first word, word count]) as a lookup: word index to the first word of its filler, or -1. */
export function fillerStarts(count: number, ranges: ReadonlyArray<readonly [number, number]> | undefined): Int32Array {
  const out = new Int32Array(count).fill(-1);
  for (const [from, n] of ranges ?? []) for (let i = from; i < Math.min(count, from + Math.max(1, n)); i++) out[i] = from;
  return out;
}
