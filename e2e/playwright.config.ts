import path from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * End-to-end browser tests against the running local stack (see e2e/README.md):
 * frontend https://localhost:3000, backend :8000, LiveKit :7880, Mongo, Redis,
 * and R2 for uploads. Tests share one test session and test account, so they
 * run one at a time.
 */
function viewportFromEnv(v: string | undefined): { width: number; height: number } | null {
  const m = /^(\d+)x(\d+)$/.exec(v ?? '');
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

/**
 * Every run names its own stack: no default ever points at https://localhost:3000, :8000 or Mongo on :27017
 * (the owner's dev servers; specs' own `?? 'https://localhost:8000'` fallbacks never apply past this).
 */
const missing = ['E2E_BASE_URL', 'E2E_API_URL'].filter((k) => !process.env[k]);
if (!process.env.E2E_MONGO_URI && !process.env.E2E_MONGO_DB) missing.push('E2E_MONGO_URI (or E2E_MONGO_DB)');
if (missing.length) throw new Error(`Set ${missing.join(', ')} for this stack. The e2e tests never fall back to the shared dev servers on 3000/8000/27017.`);

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  outputDir: './.results',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  globalSetup: './support/global-setup.ts',
  use: {
    baseURL: process.env.E2E_BASE_URL,
    // The host is signed in once (support/global-setup.ts); guests use SIGNED_OUT.
    storageState: path.join(__dirname, '.auth/host.json'),
    ignoreHTTPSErrors: true,
    // E2E_VIEWPORT=390x844 runs the same specs at phone size.
    viewport: viewportFromEnv(process.env.E2E_VIEWPORT) ?? { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    channel: 'chrome',
    // No permissions here: they would reach Safari contexts too, where an explicit list
    // means "blocked". Chrome's fake-device flag grants camera and mic by itself.
    // --disable-audio-output: a timer-driven fake speaker, so Web Audio runs whatever the machine's output
    // is doing. With the lid closed and the built-in speakers still the default, Chrome's audio clock stalls
    // at 0.005 s and every AudioContext (lossless WAV recorder, mic meters, Go-live mic check) gets no samples.
    launchOptions: {
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--disable-audio-output'],
    },
  },
});
