/**
 * Which AI provider runs each feature (services/aiProviders/config.ts, registry.ts), with no network.
 *   run: npx tsx src/services/aiProviders/__checks__/ai-provider-config.check.ts
 *
 * Asserts: defaults keep today's local services in development; production
 * refuses local-dev translation and the XTTS voice (licence) with a warning and
 * the not-set-up state, but allows local Whisper; a hosted id without its key
 * is not set up and names the env var; unknown ids are not set up; the
 * registry hands out null for every not-ready feature and requireProvider
 * turns that into NotSetUpError; info never carries a key; text chunking and
 * speaker labels behave.
 */
import { resolveAiChoices } from '../config';
import { buildRegistry, requireProvider } from '../registry';
import { buildTranscript, chunkText, languageCode, speakerLabeler } from '../shared';
import { NotSetUpError } from '../types';
import { done, ok, settings, stubFetch } from './stub';

function defaults(): void {
  const c = resolveAiChoices(settings());
  ok('dev default transcribe = local, ready', c.transcribe.id === 'local' && c.transcribe.ready);
  ok('dev default translate = local-dev, ready', c.translate.id === 'local-dev' && c.translate.ready);
  ok('dev default tts = local-dev, ready', c.tts.id === 'local-dev' && c.tts.ready);
  ok('dev defaults warn about nothing', c.warnings.length === 0, c.warnings);
}

function licenceGuard(): void {
  const c = resolveAiChoices(settings({ NODE_ENV: 'production', TRANSLATE_PROVIDER: 'local-dev', TTS_PROVIDER: 'local-dev' }));
  ok('production refuses local-dev translation', !c.translate.ready && c.translate.reason === 'licence');
  ok('production refuses XTTS voice', !c.tts.ready && c.tts.reason === 'licence');
  ok('production keeps local Whisper (MIT)', c.transcribe.ready && c.transcribe.id === 'local');
  ok('licence warnings name both', c.warnings.some((w) => w.startsWith('translate') && /unofficial/.test(w)) && c.warnings.some((w) => w.startsWith('tts') && /non-commercial|CPML/.test(w)), c.warnings);
  const unset = resolveAiChoices(settings({ NODE_ENV: 'production' }));
  ok('production with nothing set refuses the defaults too', unset.translate.reason === 'licence' && unset.tts.reason === 'licence');
  const r = buildRegistry(settings({ NODE_ENV: 'production' }));
  ok('refused providers are null in the registry', r.translator === null && r.tts === null && r.transcriber !== null);
  const info = r.info();
  ok('info says why (licence)', info.find((p) => p.kind === 'tts')?.reason === 'licence' && info.find((p) => p.kind === 'translate')?.ready === false);
  let thrown: unknown = null;
  try { requireProvider(r, 'tts', r.tts); } catch (e) { thrown = e; }
  ok('requireProvider -> NotSetUpError(licence)', thrown instanceof NotSetUpError && thrown.kind === 'tts' && thrown.reason === 'licence');
  const hosted = resolveAiChoices(settings({ NODE_ENV: 'production', TRANSLATE_PROVIDER: 'deepl', DEEPL_API_KEY: 'k', TTS_PROVIDER: 'azure', AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'eastus' }));
  ok('production with licensed providers and keys is ready', hosted.translate.ready && hosted.tts.ready && hosted.warnings.length === 0, hosted.warnings);
}

function missingKeys(): void {
  const c = resolveAiChoices(settings({ TRANSCRIBE_PROVIDER: 'Deepgram', TRANSLATE_PROVIDER: 'google-cloud', TTS_PROVIDER: 'azure', AZURE_SPEECH_KEY: 'k' }));
  ok('id is case-insensitive', c.transcribe.id === 'deepgram');
  ok('no key -> not ready, no-key', !c.transcribe.ready && c.transcribe.reason === 'no-key' && c.translate.reason === 'no-key');
  ok('azure needs key AND region', c.tts.reason === 'no-key');
  ok('warning names the env var', c.warnings.some((w) => w.includes('DEEPGRAM_API_KEY')) && c.warnings.some((w) => w.includes('AZURE_SPEECH_REGION')), c.warnings);
  const r = buildRegistry(settings({ TRANSCRIBE_PROVIDER: 'openai', TRANSLATE_PROVIDER: 'deepl', TTS_PROVIDER: 'elevenlabs' }));
  ok('missing keys -> all null', r.transcriber === null && r.translator === null && r.tts === null);
  let thrown: unknown = null;
  try { requireProvider(r, 'transcribe', r.transcriber); } catch (e) { thrown = e; }
  ok('requireProvider -> NotSetUpError(no-key)', thrown instanceof NotSetUpError && thrown.reason === 'no-key');
  const u = resolveAiChoices(settings({ TTS_PROVIDER: 'polly' }));
  ok('unknown id -> not set up', !u.tts.ready && u.tts.reason === 'unknown-provider' && u.tts.id === null);
}

function infoHasNoSecrets(): void {
  const secret = 'sk-very-secret-123';
  const r = buildRegistry(settings({ TRANSCRIBE_PROVIDER: 'openai', OPENAI_API_KEY: secret, TRANSLATE_PROVIDER: 'google-cloud', GOOGLE_CLOUD_API_KEY: secret, TTS_PROVIDER: 'google', ENHANCE_PROVIDER: 'auphonic', AUPHONIC_API_KEY: secret, AVATAR_PROVIDER: 'tavus', TAVUS_API_KEY: secret }), stubFetch([]));
  const text = JSON.stringify(r.info()) + r.choices.warnings.join(' ');
  ok('info and warnings never contain a key', !text.includes(secret));
  ok('hosted flags', r.info().every((p) => p.hosted && p.ready));
  ok('openai has a 25 MB upload limit, pieces mode', r.transcriber?.mode === 'pieces' && r.transcriber.maxUploadBytes === 25 * 1024 * 1024);
}

function helpers(): void {
  const text = 'One two three. Four five six! Seven eight nine? ' + 'x'.repeat(30);
  const pieces = chunkText(text, 20);
  ok('chunks respect the limit', pieces.every((p) => p.length <= 20), pieces);
  ok('chunks keep every character (minus spacing)', pieces.join('').replace(/\s/g, '') === text.replace(/\s/g, ''));
  ok('short text is one chunk', chunkText('Hello there.', 100).length === 1);
  ok('empty text -> no chunks', chunkText('   ', 10).length === 0);
  const label = speakerLabeler();
  ok('speakers numbered by first appearance', label(1) === 'Speaker 1' && label(0) === 'Speaker 2' && label(1) === 'Speaker 1' && label(undefined) === undefined);
  ok('language names -> codes', languageCode('english') === 'en' && languageCode('pt-BR') === 'pt' && languageCode(undefined) === 'en');
  const t = buildTranscript('en', [{ start: 0.123, end: 0.5, text: ' Hi ' }, { start: 0.6, end: 0.55, text: '', speaker: 'Speaker 1' }, { start: 0.6, end: 1.004, text: 'there', speaker: 'Speaker 1' }]);
  ok('transcript shape: rounded, trimmed, empty dropped', t.words.length === 2 && t.words[0].start === 0.12 && t.words[0].text === 'Hi' && t.words[0].confidence === 1 && !('speaker' in t.words[0]));
  ok('transcript keeps speaker, fullText, duration from last word', t.words[1].speaker === 'Speaker 1' && t.fullText === 'Hi there' && t.duration === 1);
}

/** The no-training promise: a DeepL API Free key (its terms allow training on the texts) is refused in production, Pro is fine. */
function noTraining(): void {
  const free = resolveAiChoices(settings({ NODE_ENV: 'production', TRANSLATE_PROVIDER: 'deepl', DEEPL_API_KEY: 'abc:fx' }));
  ok('production refuses a DeepL API Free key', !free.translate.ready && free.translate.reason === 'licence' && free.warnings.some((w) => w.includes('DeepL API Free')));
  const pro = resolveAiChoices(settings({ NODE_ENV: 'production', TRANSLATE_PROVIDER: 'deepl', DEEPL_API_KEY: 'abc' }));
  ok('production takes a DeepL API Pro key', pro.translate.ready);
  ok('development still takes a free key', resolveAiChoices(settings({ TRANSLATE_PROVIDER: 'deepl', DEEPL_API_KEY: 'abc:fx' })).translate.ready);
}

defaults();
licenceGuard();
noTraining();
missingKeys();
infoHasNoSecrets();
helpers();
done();
