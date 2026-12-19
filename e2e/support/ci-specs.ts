/**
 * Which browser tests CI leaves out, and why (docs/CI.md lists the same).
 * Each entry names what CI does not have yet; when that arrives, delete the
 * entry and the spec runs. Used by e2e/playwright.ci.config.ts.
 *
 * The other transcript specs (editor-turn-drag, editor-text-edit,
 * transcript-helpers, editor-captions, editor-caption-files) run in CI on the
 * transcript scripts/ci/e2e-takes.mjs --transcript writes to the video take.
 */
export type CiGap = 'transcription' | 'speech' | 'egress' | 'macos' | 'local-only';

export const CI_SKIPPED: Record<string, { needs: CiGap; why: string }> = {
  'meeting-mode.spec.ts': { needs: 'transcription', why: 'live transcript from the Whisper service on :5002; the guest speech is made with macOS say' },
  'editor-transcript.spec.ts': { needs: 'speech', why: 'its silence clean-up measures pauses in the take\'s real speech; CI takes carry Chrome\'s fake-mic tone, which has none' },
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
 *
 * @needs-webkit-camera: Playwright's WebKit on Linux has no camera or mic at
 * all (enumerateDevices() is empty and getUserMedia answers
 * OverconstrainedError "Invalid constraint"), and Playwright cannot grant
 * WebKit camera/microphone permission ("Unknown permission: camera"). Its
 * macOS WebKit has mock devices. Checked 2026-12-04 on Playwright 1.56.1
 * (webkit-2215) in mcr.microsoft.com/playwright:v1.56.1-noble; docs/CI.md.
 */
export const CI_SKIP_TAGS = /@needs-(transcription|egress|macos|tts|llm|gpu|webkit-camera|lk-cli)\b/;
