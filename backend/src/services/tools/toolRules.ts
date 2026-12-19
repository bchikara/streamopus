/**
 * The one-click tools on a recording (Tools hub, drop a file, quick actions,
 * ⌘K) and the automatic results after an upload or a finished take. Pure: no
 * database, no env, so __checks__/tool-rules.check.ts runs it alone.
 *
 * Every tool except Clean audio starts from the transcript: when there is none
 * yet, the tool starts the transcript and the cascade does the rest (clips and
 * chapters follow a transcript by themselves, queues/transcriptionQueue.ts
 * afterTranscript). Mirrored by frontend lib/tools/registry.ts (same ids).
 */

export const TOOL_IDS = ['transcript', 'clips', 'captions', 'clean-audio', 'chapters', 'translate'] as const;
export type ToolId = (typeof TOOL_IDS)[number];

export const isToolId = (v: unknown): v is ToolId => typeof v === 'string' && (TOOL_IDS as readonly string[]).includes(v);

/** Where the take page opens for a tool's result (frontend SessionPage `?tab=`). */
export const TOOL_TAB: Record<ToolId, 'transcript' | 'moments' | 'overview'> = {
  transcript: 'transcript', clips: 'moments', captions: 'transcript', 'clean-audio': 'overview', chapters: 'transcript', translate: 'transcript',
};

export interface TakeState {
  /** Words are stored. */
  hasTranscript: boolean;
  /** A transcript is queued or being written. */
  transcriptBusy: boolean;
}

/** What one press of a tool starts on the server. `open` = nothing to start, the result is on the page (or needs a choice there). */
export type ToolStep = 'transcript' | 'clips' | 'chapters' | 'enhance' | 'wait' | 'open';

export function toolStep(tool: ToolId, s: TakeState): ToolStep {
  if (tool === 'clean-audio') return 'enhance';
  if (!s.hasTranscript) return s.transcriptBusy ? 'wait' : 'transcript';
  if (tool === 'clips') return 'clips';
  if (tool === 'chapters') return 'chapters';
  // Transcript, captions (SRT/VTT from it) and translate (pick a language on the page): already there.
  return 'open';
}

/** The plain line shown after a tool was pressed. */
export function toolMessage(tool: ToolId, step: ToolStep): string {
  if (step === 'wait') return 'The transcript is being written. This follows by itself once it is done.';
  if (step === 'transcript') {
    if (tool === 'transcript') return 'Writing the transcript. It shows on the recording when it is done.';
    if (tool === 'clips') return 'Writing the transcript first. Clips follow by themselves.';
    if (tool === 'chapters') return 'Writing the transcript first. Chapters and show notes follow by themselves.';
    if (tool === 'captions') return 'Writing the transcript first. Captions are made from it.';
    return 'Writing the transcript first. Then pick a language.';
  }
  if (step === 'clips') return 'Finding the best moments. They show under Moments.';
  if (step === 'chapters') return 'Chapters are ready.';
  if (step === 'enhance') return 'Cleaning the audio. Listen before and after on the recording.';
  if (tool === 'captions') return 'Captions are ready to download as SRT or VTT.';
  if (tool === 'translate') return 'Pick a language on the recording.';
  return 'The transcript is ready.';
}

/** Inputs to the automatic run after an upload or a finished take. */
export interface AutoInput {
  /** Server switch (UPLOAD_AUTO_TRANSCRIBE). */
  serverOn: boolean;
  /** Settings > AI services "Automatic transcript and clips" (on unless turned off). */
  userOn: boolean;
  hasSound: boolean;
  hasTranscript: boolean;
  /** A transcript is queued or being written already. */
  transcriptBusy: boolean;
}

export type AutoDecision = { run: true } | { run: false; reason: 'server-off' | 'user-off' | 'no-sound' | 'done' | 'busy' };

/**
 * Whether the automatic transcript (and so clips and chapters) starts. Plan
 * limits and the AI budget are not decided here: the start itself goes
 * through services/transcriptStart.ts, which refuses over the plan's AI time
 * and when no provider is set up, exactly as the button does.
 */
export function autoDecision(i: AutoInput): AutoDecision {
  if (!i.serverOn) return { run: false, reason: 'server-off' };
  if (!i.userOn) return { run: false, reason: 'user-off' };
  if (!i.hasSound) return { run: false, reason: 'no-sound' };
  if (i.hasTranscript) return { run: false, reason: 'done' };
  if (i.transcriptBusy) return { run: false, reason: 'busy' };
  return { run: true };
}

/** The show every dropped file lands in when no show was picked (Library "Uploads"). */
export const UPLOADS_SHOW = 'Uploads';
