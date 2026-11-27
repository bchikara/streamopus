import path from 'node:path';
import { defineConfig } from '@playwright/test';
import base from './playwright.config';
import { CI_SKIPPED, CI_SKIP_TAGS, OTHER_BROWSER_SPECS, OTHER_BROWSER_TESTS } from './support/ci-specs';

/**
 * The browser tests as CI runs them (docs/CI.md): the local config plus one
 * retry, traces kept for failures, a blob report per shard (merged into one
 * HTML report), and the specs CI cannot run yet left out (support/ci-specs.ts).
 *
 *   chrome          every Chrome spec, sharded:  --project=chrome --shard=1/4
 *   other-browsers  Safari (WebKit) and Firefox guests, non-blocking in CI
 */
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const anyFile = (name: string): string => `**/${name}`;
const otherBrowsers = new RegExp([...OTHER_BROWSER_SPECS, ...OTHER_BROWSER_TESTS].map(escape).join('|'));

export default defineConfig({
  ...base,
  retries: 1,
  forbidOnly: true,
  reporter: [['list'], ['github'], ['blob', { outputDir: path.join(__dirname, '.blob-report') }]],
  use: { ...base.use, trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chrome',
      testIgnore: [...Object.keys(CI_SKIPPED), ...OTHER_BROWSER_SPECS].map(anyFile),
      grepInvert: new RegExp(`${CI_SKIP_TAGS.source}|${OTHER_BROWSER_TESTS.map(escape).join('|')}`),
    },
    {
      name: 'other-browsers',
      testMatch: [...OTHER_BROWSER_SPECS, 'join.spec.ts'].map(anyFile),
      // Matched against "<file> <title>": whole Safari/Firefox files, and the WebKit test inside join.spec.ts.
      grep: otherBrowsers,
      grepInvert: CI_SKIP_TAGS,
    },
  ],
});
