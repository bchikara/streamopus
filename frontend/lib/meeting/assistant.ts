/**
 * The live meeting assistant as the panel shows it (backend
 * controllers/meetingAssistantController.ts). Pure, so
 * __checks__/assistant-view.check.mjs runs it with nothing started.
 */

export type AssistantWho = 'host' | 'everyone';
export interface AssistantSettings { enabled: boolean; who: AssistantWho }
/** 'off': the workspace's meeting rules keep meeting text away from AI (backend utils/meetingPolicy.ts). */
export type AiState = 'answer' | 'not-set-up' | 'failed' | 'limit' | 'off';
/** The workspace's ceiling over the host's settings. */
export type AssistantPolicy = 'everyone' | 'host' | 'off';

export interface AskItem { text: string; lineId?: string; startMs?: number; speaker?: string; owner?: string; due?: string }
export interface PastMoment { meetingId: string; meeting: string; lineId: string; startMs: number; speaker: string; text: string }
export interface AskView {
  id: string; question: string; via: 'text' | 'voice'; mode: 'ai' | 'rules'; intent: 'actions' | 'summary' | 'search';
  answer: string; items: AskItem[]; past: PastMoment[]; shared: boolean; at: number;
  /** Only on the answer just given: what the AI did. */
  ai?: AiState;
}

export interface AssistantState { settings: AssistantSettings; canAsk: boolean; signedIn: boolean; aiAvailable: boolean; asks: AskView[]; policy?: AssistantPolicy; aiWriting?: boolean }

export const QUESTION_MAX = 300;
/** Longest spoken question; the clip stops by itself after this. */
export const VOICE_MAX_MS = 20_000;
/** Shorter than this is a tap, not a question: nothing is sent. */
export const VOICE_MIN_MS = 600;

export const SUGGESTIONS = ['Summarise the last 10 minutes', 'List action items so far', 'What did we decide?'] as const;

/** Adds or replaces an answer, keeping the newest 30, oldest first. */
export function mergeAsk(list: ReadonlyArray<AskView>, ask: AskView): AskView[] {
  const rest = list.filter((a) => a.id !== ask.id);
  return [...rest, ask].sort((a, b) => a.at - b.at).slice(-30);
}

/** The one calm line under an answer about how it was written, or null when the AI answered. */
export function aiNote(a: Pick<AskView, 'mode' | 'ai'>): string | null {
  if (a.mode === 'ai') return null;
  if (a.ai === 'failed') return 'AI did not answer this time. Read from the transcript instead.';
  if (a.ai === 'limit') return 'This month\'s AI writing is used up. Read from the transcript instead.';
  if (a.ai === 'off') return 'AI writing is off for meetings in this workspace. Read from the transcript instead.';
  return 'Read from the transcript by keywords and rules.';
}

/** Why the box is closed, or null when the person may ask. */
export function closedLine(s: Pick<AssistantState, 'settings' | 'canAsk' | 'signedIn' | 'policy'>): string | null {
  if (s.canAsk) return null;
  if (s.policy === 'off') return 'An admin turned the assistant off for meetings in this workspace.';
  if (!s.settings.enabled) return 'The host turned the assistant off for this meeting.';
  if (!s.signedIn) return 'Sign in to Cue to ask the assistant.';
  if (s.policy === 'host') return 'In this workspace only the host may ask the assistant.';
  return 'The host lets only the host ask the assistant in this meeting.';
}

/** A failed ask in one plain line. */
export function failureLine(status: number, code?: string, message?: string): string {
  if (status === 0) return 'Cannot reach Cue. Check your connection and try again.';
  if (status === 429) return 'You asked a lot just now. Try again in a few minutes.';
  if (code === 'no-words') return 'Cue did not catch a question. Hold the button and try again.';
  if (code === 'transcriber-down') return 'Voice questions are unavailable right now. Type it instead.';
  if (status === 403 && message) return message;
  if (status === 410) return 'This meeting has ended.';
  return 'Could not answer that. Try again.';
}

/** The browser's best short-clip format (the transcription service reads webm, ogg and mp4). */
export function clipMime(supported: (t: string) => boolean): string | null {
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find(supported) ?? null;
}

/** Whether a held clip is worth sending. */
export function clipWorthSending(heldMs: number, bytes: number): boolean {
  return heldMs >= VOICE_MIN_MS && bytes >= 200;
}
