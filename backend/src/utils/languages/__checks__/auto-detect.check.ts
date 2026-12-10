// Standalone check: the spoken language is detected on short samples (ai-more-languages).
//
//   run (from backend/):  npx tsx src/utils/languages/__checks__/auto-detect.check.ts
//   live: LANGUAGE_CHECK_TRANSCRIBE_URL=http://localhost:5002 (opt in: a CPU model takes up to a minute a sample)
//         and LANGUAGE_CHECK_SERVICE_SECRET
//             (the service's AI_SERVICE_SECRET, when it has one).
//
// Five spoken samples of about five seconds (Hebrew, Spanish, German, Japanese, Hindi; fixtures/speech-*.ogg,
// made with macOS voices) go through the local Whisper adapter (services/aiProviders/transcribers.ts) with no
// language asked. When LANGUAGE_CHECK_TRANSCRIBE_URL names a running transcription service, the real model listens; otherwise its saved
// answers from a run with the `small` model (fixtures/detect-answers.json) stand in. Either way the detected
// language must be the sample's, in Cue's spelling, and offered by the registry for that model; naming a
// language sends it instead of detecting.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { localTranscriber } from '../../../services/aiProviders/transcribers';
import type { Fetcher } from '../../../services/aiProviders/types';
import { canonicalLanguage } from '../catalog';
import { transcribeTiers } from '../menu';
import { providerCode } from '../providerLanguages';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const FIX = path.join(__dirname, 'fixtures');
const SAMPLES = ['he', 'es', 'de', 'ja', 'hi'];
const liveUrl = process.env.LANGUAGE_CHECK_TRANSCRIBE_URL;
const base = liveUrl ?? 'http://localhost:5002';
const secret = process.env.LANGUAGE_CHECK_SERVICE_SECRET;

async function serviceUp(): Promise<boolean> {
  if (!liveUrl) return false;
  try {
    const res = await fetch(`${base}/languages`, { signal: AbortSignal.timeout(1500) });
    const body = (await res.json()) as { detect?: boolean };
    return res.ok && body.detect === true;
  } catch { return false; }
}

/** The saved answers, as the service would send them, and every request the adapter made. */
function savedService(): { fetch: Fetcher; asked: Array<Record<string, unknown>> } {
  const answers = JSON.parse(fs.readFileSync(path.join(FIX, 'detect-answers.json'), 'utf8')) as Record<string, unknown>;
  const asked: Array<Record<string, unknown>> = [];
  const fake: Fetcher = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    asked.push(body);
    const lang = /speech-([a-z]+)\.ogg$/.exec(String(body.audio_path))?.[1] ?? '';
    const answer = answers[lang] as { transcript: Record<string, unknown> } | undefined;
    const out = answer && body.language ? { ...answer, transcript: { ...answer.transcript, language: body.language } } : answer;
    return new Response(JSON.stringify(out ?? { success: false, error: 'no sample' }), { status: out ? 200 : 500, headers: { 'content-type': 'application/json' } });
  };
  return { fetch: fake, asked };
}

async function main(): Promise<void> {
  const live = await serviceUp();
  const saved = savedService();
  const fetcher: Fetcher = live ? (url, init) => fetch(url, init) : saved.fetch;
  const adapter = localTranscriber(base, { fetch: fetcher }, secret);
  // The service only reads files from its temp folder: copy the samples there.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-detect-'));
  const offered = transcribeTiers('local', 'small');
  for (const lang of SAMPLES) {
    const file = path.join(dir, `speech-${lang}.ogg`);
    fs.copyFileSync(path.join(FIX, `speech-${lang}.ogg`), file);
    try {
      const t = await adapter.transcribe({ file, timeoutMs: 300_000 });
      const got = canonicalLanguage(t.language);
      check(got === lang, `${lang}: detected ${got} (${live ? 'live model' : 'saved answer'})`, t.language);
      check(!!got && got in offered, `${lang}: the detected language is one the registry offers`);
      check(t.words.length > 0, `${lang}: words came back`);
    } catch (error) {
      check(false, `${lang}: transcribed`, (error as Error).message);
    }
  }
  // Naming the language sends it (in the provider's spelling) instead of detecting.
  const named = savedService();
  const t = await localTranscriber(base, { fetch: named.fetch }).transcribe({ file: path.join(dir, 'speech-es.ogg'), language: providerCode('transcribe', 'local', 'es') });
  check(named.asked[0]?.language === 'es' && t.language === 'es', 'a named language is sent, not detected', named.asked[0]);
  check(saved.asked.every((b) => b.language === null) || live, 'detection sends no language');
  fs.rmSync(dir, { recursive: true, force: true });
  process.stdout.write(`  mode: ${live ? `live service at ${base}` : 'saved answers'}\n\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main();
