// Standalone check for the shared language registry (ai-more-languages).
//
//   run (from backend/):  npx tsx src/utils/languages/__checks__/language-registry.check.ts
//   optional: LANGUAGE_CHECK_TRANSCRIBE_URL / LANGUAGE_CHECK_TRANSLATE_URL (default localhost:5002 / :5003):
//             when a local service answers, its live list is used; otherwise the saved copy in fixtures/.
//
// Asserts every language the registry offers is backed by the service that would do it: the local Whisper
// list equals the model's own table (GET /languages of transcription-service), the translation list equals
// the Google table the translation service uses (its GET /languages), the XTTS voice languages equal XTTS's
// config; every code is Cue's spelling and has a real name; the frontend twin of catalog.ts is the same
// file; the menu offers nothing a provider cannot do (dub = translate AND voice, English-only Whisper =
// English, smaller Whisper models are a tier worse); provider spellings at the edge; timed translation lines
// keep their count even when a provider merges lines; caption files mark right-to-left lines.

import fs from 'fs';
import path from 'path';
import { canonicalLanguage, isRtlLanguage, languageName, lineDirection, nativeName } from '../catalog';
import { dubTiers, languageMenu, offers, transcribeTiers, translateTiers, voiceTiers } from '../menu';
import {
  ASSEMBLYAI_LANGUAGES, CLOUD_VOICE_LANGUAGES, DEEPGRAM_LANGUAGES, DEEPL_LANGUAGES, ELEVENLABS_LANGUAGES, GOOGLE_TRANSLATE_LANGUAGES,
  OPENAI_TRANSCRIBE_LANGUAGES, WHISPER_LANGUAGES, XTTS_LANGUAGES, providerCode, whisperTier,
} from '../providerLanguages';
import { cleanLineText, fullTextOf, linesOfWords, translateLines } from '../timedLines';
import { bidiLine, PDF, RLE, srtOf, vttOf } from '../../subtitleFile';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const FIX = path.join(__dirname, 'fixtures');
const fixture = (name: string): { languages: string[] } => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8')) as { languages: string[] };
const sameSet = (a: Iterable<string>, b: Iterable<string>) => {
  const x = new Set(a); const y = new Set(b);
  return { missing: [...y].filter((c) => !x.has(c)), extra: [...x].filter((c) => !y.has(c)) };
};

async function live(url: string): Promise<string[] | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    const body = (await res.json()) as { languages?: Array<string | { code: string }> };
    return (body.languages ?? []).map((l) => (typeof l === 'string' ? l : l.code));
  } catch { return null; }
}

async function backedByServices(): Promise<void> {
  const tUrl = `${process.env.LANGUAGE_CHECK_TRANSCRIBE_URL ?? 'http://localhost:5002'}/languages`;
  const gUrl = `${process.env.LANGUAGE_CHECK_TRANSLATE_URL ?? 'http://localhost:5003'}/languages`;
  const whisperLive = await live(tUrl);
  const whisper = (whisperLive && whisperLive.length > 1 ? whisperLive : fixture('whisper-languages.json').languages).map((c) => canonicalLanguage(c) ?? c);
  const w = sameSet(Object.keys(WHISPER_LANGUAGES), whisper);
  check(w.missing.length === 0 && w.extra.length === 0, `Whisper list = the model's own table (${whisperLive ? 'live service' : 'saved copy'})`, w);
  const googleLive = await live(gUrl);
  const google = googleLive ?? fixture('google-languages.json').languages;
  const g = sameSet(Object.keys(GOOGLE_TRANSLATE_LANGUAGES), google.map((c) => canonicalLanguage(c) ?? c));
  check(g.missing.length === 0 && g.extra.length === 0, `Google translation list = the service's table (${googleLive ? 'live service' : 'saved copy'})`, g);
  const x = sameSet(Object.keys(XTTS_LANGUAGES), fixture('xtts-languages.json').languages.map((c) => canonicalLanguage(c) ?? c));
  check(x.missing.length === 0 && x.extra.length === 0, 'XTTS voice languages = XTTS config', x);
  process.stdout.write(`  whisper ${whisperLive ? 'live' : 'fixture'}, translation ${googleLive ? 'live' : 'fixture'}\n`);
}

function codesAndNames(): void {
  const tables = { WHISPER_LANGUAGES, OPENAI_TRANSCRIBE_LANGUAGES, DEEPGRAM_LANGUAGES, ASSEMBLYAI_LANGUAGES, GOOGLE_TRANSLATE_LANGUAGES, DEEPL_LANGUAGES, ELEVENLABS_LANGUAGES, CLOUD_VOICE_LANGUAGES, XTTS_LANGUAGES };
  for (const [name, table] of Object.entries(tables)) {
    const bad = Object.keys(table).filter((c) => canonicalLanguage(c) !== c);
    check(bad.length === 0, `${name}: every code is Cue's spelling`, bad);
    const nameless = Object.keys(table).filter((c) => languageName(c) === c.toUpperCase() || !nativeName(c));
    check(nameless.length === 0, `${name}: every code has a name`, nameless);
  }
  for (const [raw, want] of [['iw', 'he'], ['jw', 'jv'], ['zh-CN', 'zh'], ['zh-cn', 'zh'], ['zh-tw', 'zh-TW'], ['ZH-HANT', 'zh-TW'], ['nb', 'no'], ['pt-BR', 'pt'], ['EN', 'en'], ['fil', 'tl']] as const) {
    check(canonicalLanguage(raw) === want, `canonical ${raw} -> ${want}`, canonicalLanguage(raw));
  }
  check(canonicalLanguage('../etc') === null && canonicalLanguage('') === null && canonicalLanguage(42) === null, 'non-codes refused');
  check(languageName('he') === 'Hebrew' && nativeName('he') === 'עברית' && languageName('zh-TW') === 'Chinese (Traditional)', 'names');
  check(isRtlLanguage('ar') && isRtlLanguage('he') && isRtlLanguage('fa') && isRtlLanguage('ur') && !isRtlLanguage('en') && !isRtlLanguage('hi'), 'right-to-left languages');
  check(lineDirection('שלום עולם.') === 'rtl' && lineDirection('مرحبا') === 'rtl' && lineDirection('123 hello') === 'ltr' && lineDirection('Cue: مرحبا') === 'ltr', 'first-strong direction');
  const twin = (p: string) => fs.readFileSync(p, 'utf8');
  check(twin(path.resolve(__dirname, '../catalog.ts')) === twin(path.resolve(__dirname, '../../../../../frontend/lib/languages/catalog.ts')), 'frontend/lib/languages/catalog.ts is the same file');
}

function menuRules(): void {
  const local = languageMenu({ transcribe: { id: 'local', model: 'large-v3' }, translate: { id: 'local-dev' }, tts: { id: 'local-dev' } });
  check(local.transcribe.languages.length === 100 && local.transcribe.detect, 'local Whisper offers its 100 languages and detects', local.transcribe.languages.length);
  check(local.voice.languages.map((l) => l.code).join() === 'en', 'local voice service without XTTS: English only');
  check(local.dub.languages.map((l) => l.code).join() === 'en', 'dub = translate AND voice');
  const xtts = languageMenu({ transcribe: { id: null }, translate: { id: 'deepl' }, tts: { id: 'local-dev', localVoiceLanguages: ['en', 'he', 'es', 'xx'] } });
  check(offers(xtts.voice.languages, 'es') && !offers(xtts.voice.languages, 'he') && !offers(xtts.voice.languages, 'xx'), 'a voice language must be an XTTS language');
  check(!xtts.transcribe.ready && xtts.transcribe.languages.length === 0 && !xtts.transcribe.detect, 'no provider, nothing offered');
  const en = transcribeTiers('local', 'small.en');
  check(Object.keys(en).join() === 'en', 'English-only model offers English only');
  check(!languageMenu({ transcribe: { id: 'local', model: 'small.en' }, translate: { id: null }, tts: { id: null } }).transcribe.detect, 'English-only model does not detect');
  check(whisperTier('he', 'large-v3') === 'fair' && whisperTier('he', 'small') === 'rough' && whisperTier('es', 'small') === 'good' && whisperTier('de', 'base') === 'good' && whisperTier('ko', 'small') === 'fair', 'smaller Whisper models are a tier worse outside the top languages');
  check(whisperTier('xx', 'small') === null, 'unknown language has no tier');
  check(dubTiers({ es: 'good', he: 'good' }, { es: 'fair' }).es === 'fair' && !('he' in dubTiers({ he: 'good' }, {})), 'dub takes the weaker tier and needs a voice');
  check(Object.keys(translateTiers('deepl')).includes('he') && !Object.keys(translateTiers('deepl')).includes('sw'), 'DeepL list');
  check(Object.keys(voiceTiers('elevenlabs')).length === 29, 'ElevenLabs 29 languages');
  check(Object.keys(transcribeTiers('openai')).length === 57, 'OpenAI 57 languages', Object.keys(transcribeTiers('openai')).length);
  const sorted = local.translate.languages.map((l) => l.name);
  check(sorted.join('|') === [...sorted].sort((a, b) => a.localeCompare(b, 'en')).join('|'), 'lists in name order');
  check(local.translate.languages.find((l) => l.code === 'he')?.rtl === true, 'entries carry rtl');
}

function providerSpellings(): void {
  check(providerCode('transcribe', 'local', 'jv') === 'jw' && providerCode('transcribe', 'local', 'zh-TW') === 'zh' && providerCode('transcribe', 'deepgram', 'zh-TW') === 'zh-TW', 'transcription spellings');
  check(providerCode('translate', 'google-cloud', 'zh') === 'zh-CN' && providerCode('translate', 'local-dev', 'he') === 'he', 'translation spellings');
}

async function timedLines(): Promise<void> {
  const words = [
    { start: 0, end: 0.4, text: 'Hello', speaker: 'A' }, { start: 0.45, end: 0.9, text: 'there.', speaker: 'A' },
    { start: 1.0, end: 1.3, text: 'How', speaker: 'A' }, { start: 1.35, end: 1.6, text: 'are', speaker: 'A' }, { start: 1.65, end: 1.9, text: 'you?', speaker: 'A' },
    { start: 3.5, end: 3.9, text: 'Fine', speaker: 'B' }, { start: 3.95, end: 4.2, text: 'thanks', speaker: 'B' },
  ];
  const lines = linesOfWords(words, 'en');
  check(lines.length === 2 && lines[0].source === 'Hello there. How are you?' && lines[1].speaker === 'B' && lines[1].start === 3.5, 'lines break on speakers and silences', lines);
  check(linesOfWords([{ start: 0, end: 1, text: '你好' }, { start: 1, end: 2, text: '世界' }], 'zh')[0].source === '你好世界', 'no spaces in Chinese');
  // A provider that merges lines: the batch is halved until counts match.
  let calls = 0;
  const merging = async (text: string) => { calls++; const parts = text.split('\n'); return parts.length > 2 ? parts.slice(0, 2).join(' ') : parts.map((p) => `>${p}`).join('\n'); };
  const out = await translateLines(['a', 'b', 'c', 'd', 'e'], merging);
  check(out.join(',') === '>a,>b,>c,>d,>e' && calls > 1, 'line count kept when the provider merges lines', { out, calls });
  const kept = await translateLines(['one', 'two'], async (t) => t.toUpperCase());
  check(kept.join(',') === 'ONE,TWO', 'one request when lines come back intact');
  check(fullTextOf([{ text: 'שלום' }, { text: 'עולם' }], 'he') === 'שלום עולם' && fullTextOf([{ text: '你好' }, { text: '世界' }], 'zh') === '你好世界', 'full text joins');
  check(cleanLineText('  a\nb\u0007 ') === 'a b' && cleanLineText('') === null && cleanLineText('x'.repeat(1001)) === null && cleanLineText(5) === null, 'line fixes are one clean line');
}

function captionFiles(): void {
  check(bidiLine('שלום עולם.') === `${RLE}שלום עולם.${PDF}` && bidiLine('Hello.') === 'Hello.' && bidiLine(`${RLE}x${PDF}`) === `${RLE}x${PDF}`, 'bidiLine wraps right-to-left lines once');
  const srt = srtOf([{ start: 0, end: 1, text: 'مرحبا بالعالم.\nسطر ثان؟' }, { start: 1, end: 2, text: 'Hello.' }]);
  check(srt.includes(`${RLE}مرحبا بالعالم.${PDF}\n${RLE}سطر ثان؟${PDF}`) && srt.includes('\nHello.\n'), 'SRT marks each Arabic line, leaves English alone', srt);
  const vtt = vttOf([{ start: 0, end: 1, text: 'שלום <עולם>', speaker: 'דנה' }]);
  check(vtt.includes(`<v דנה>${RLE}שלום &lt;עולם&gt;${PDF}`), 'VTT marks the Hebrew text inside the voice span, still escaped', vtt);
}

async function main(): Promise<void> {
  await backedByServices();
  codesAndNames();
  menuRules();
  providerSpellings();
  await timedLines();
  captionFiles();
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main();
