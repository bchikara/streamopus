/**
 * Which browser tests CI leaves out, and why (docs/CI.md lists the same).
 * Each entry names what CI does not have yet; when that arrives, delete the
 * entry and the spec runs. Used by e2e/playwright.ci.config.ts.
 */
export type CiGap = 'transcription' | 'egress' | 'macos' | 'local-only';

export const CI_SKIPPED: Record<string, { needs: CiGap; why: string }> = {
  'meeting-mode.spec.ts': { needs: 'transcription', why: 'live transcript from the Whisper service on :5002; the guest speech is made with macOS say' },
  'editor-turn-drag.spec.ts': { needs: 'transcription', why: 'needs a recorded take transcribed by the transcription service' },
  'editor-text-edit.spec.ts': { needs: 'transcription', why: 'needs a recorded take transcribed by the transcription service' },
  'editor-transcript.spec.ts': { needs: 'transcription', why: 'needs a recorded take transcribed by the transcription service' },
  'transcript-helpers.spec.ts': { needs: 'transcription', why: 'needs a recorded take transcribed by the transcription service' },
  'editor-captions.spec.ts': { needs: 'transcription', why: 'needs a take with a 200 to 400 word transcript from the transcription service' },
  'editor-caption-files.spec.ts': { needs: 'transcription', why: 'needs a video take with a transcript from the transcription service' },
  'stream-health.spec.ts': { needs: 'egress', why: 'a real stream through the LiveKit egress worker into MediaMTX' },
  'backup-recording.spec.ts': { needs: 'egress', why: 'the backup copy is recorded by the LiveKit egress worker' },
  'zz-audit-views.spec.ts': { needs: 'local-only', why: 'screenshot repro for UX audits, writes to AUDIT_DIR' },
};

/** Specs that launch WebKit or Firefox themselves: they run in the non-blocking "other-browsers" project. */
export const OTHER_BROWSER_SPECS = ['safari.spec.ts', 'mobile.spec.ts', 'firefox.spec.ts'];

/** Single tests inside Chrome specs that launch WebKit (titles): moved to "other-browsers" too. */
export const OTHER_BROWSER_TESTS = ['a guest can join without camera or mic'];

/**
 * Tag a single test with one of these in its title (e.g. "... @needs-egress")
 * and CI leaves it out without leaving out its whole file.
 */
export const CI_SKIP_TAGS = /@needs-(transcription|egress|macos|tts|llm)\b/;
