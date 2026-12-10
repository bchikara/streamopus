/**
 * "Ask the editor" (gap-ai-edit-assistant): what a typed request asks for,
 * read by rules so the commonest asks work with no AI at all:
 *   tighten       filler words and long silences ("tighten this", "clean it up")
 *   fillers       filler words only ("remove the ums")
 *   silences      long silences only ("cut the pauses")
 *   cut-start     the first N seconds or minutes ("cut the first 2 minutes of small talk")
 *   cut-end       the last N seconds or minutes
 *   clip          a clip of about N seconds about a topic ("make a 60 s cut about pricing")
 *   chapters      chapters from the transcript ("add chapters")
 *   other         anything else: the language model plans it when set up,
 *                 otherwise the editor says honestly that it is coming soon.
 * Pure: the checks pin it (__checks__/edit-assist.check.ts).
 */

export type AssistCommand =
  | { kind: 'tighten' }
  | { kind: 'fillers' }
  | { kind: 'silences' }
  | { kind: 'cut-start'; seconds: number }
  | { kind: 'cut-end'; seconds: number }
  | { kind: 'clip'; seconds: number; topic: string }
  | { kind: 'chapters' }
  | { kind: 'other' };

export const MAX_PROMPT_CHARS = 300;
/** Directed clipping's lengths (services/clipDirect/directed.ts DIRECT_LIMITS). */
export const CLIP_SEC = { min: 5, max: 180, fallback: 45 } as const;

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, fifty: 50, sixty: 60, ninety: 90, half: 0.5,
};

/** The prompt as the rules read it: one line, lower case, at most MAX_PROMPT_CHARS. */
export function cleanPrompt(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_PROMPT_CHARS);
}

const DURATION = /(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|forty-five|fifty|sixty|ninety|half)\s*(?:a\s+)?(-?\s*)(s|sec|secs|second|seconds|m|min|mins|minute|minutes)\b/;

/** The first length named in the text, in seconds ("2 minutes" 120, "60 s" 60, "a minute" 60, "half a minute" 30), or null. */
export function lengthIn(text: string): number | null {
  const m = DURATION.exec(text);
  if (!m) return null;
  const n = /^\d/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]];
  if (!Number.isFinite(n) || n <= 0) return null;
  const minutes = /^m/.test(m[3]);
  return Math.round(n * (minutes ? 60 : 1) * 1000) / 1000;
}

/** What follows "about", "on" or "covering": the topic of a clip. */
function topicIn(text: string): string {
  const m = /\b(?:about|on|covering|around|where (?:we|they|i) (?:talk|talks|talked) about)\s+(.+)$/.exec(text);
  return m ? m[1].replace(/[.!?]+$/, '').trim().slice(0, 120) : '';
}

const has = (text: string, re: RegExp) => re.test(text);

function clipCommand(text: string): AssistCommand | null {
  if (!has(text, /\b(clip|clips|short|shorts|reel|teaser|highlight|cut)\b/)) return null;
  const topic = topicIn(text);
  if (!topic) return null;
  const asked = lengthIn(text);
  // "a 60 s cut about pricing" is a clip; "cut the first 2 minutes" is not (no topic).
  if (!asked && !has(text, /\b(clip|clips|short|shorts|reel|teaser|highlight)\b/)) return null;
  const seconds = Math.min(CLIP_SEC.max, Math.max(CLIP_SEC.min, asked ?? CLIP_SEC.fallback));
  return { kind: 'clip', seconds, topic };
}

function edgeCommand(text: string): AssistCommand | null {
  if (!has(text, /\b(cut|remove|drop|trim|delete|lose|skip|get rid of)\b/)) return null;
  const seconds = lengthIn(text);
  if (!seconds) return null;
  if (has(text, /\b(first|opening|beginning|start|intro)\b/)) return { kind: 'cut-start', seconds };
  if (has(text, /\b(last|final|ending|end|outro)\b/)) return { kind: 'cut-end', seconds };
  return null;
}

/** The command a prompt asks for. */
export function parseCommand(raw: unknown): AssistCommand {
  const text = cleanPrompt(raw).toLowerCase();
  if (!text) return { kind: 'other' };
  const clip = clipCommand(text);
  if (clip) return clip;
  const edge = edgeCommand(text);
  if (edge) return edge;
  if (has(text, /\bchapters?\b/)) return { kind: 'chapters' };
  const fillers = has(text, /\b(filler|fillers|ums?|uhs?|umm+|uhm+|erm+|likes)\b/);
  const silences = has(text, /\b(silence|silences|silent|pauses?|dead air|gaps?|quiet bits?)\b/);
  if (fillers && silences) return { kind: 'tighten' };
  if (fillers) return { kind: 'fillers' };
  if (silences) return { kind: 'silences' };
  if (has(text, /\b(tighten|tighter|tight|snappier|snappy|clean (?:it |this )?up|cleanup|cut the fluff|trim it|shorten it|shorten this)\b/)) return { kind: 'tighten' };
  return { kind: 'other' };
}

/** True when rules can answer the command without a language model. */
export const rulesCanAnswer = (c: AssistCommand): boolean => c.kind !== 'other';
