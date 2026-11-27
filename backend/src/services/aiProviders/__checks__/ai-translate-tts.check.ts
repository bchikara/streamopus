/**
 * Translation and text-to-speech adapters against stubbed HTTP
 * (services/aiProviders/translators.ts, voices.ts).
 *   run: npx tsx src/services/aiProviders/__checks__/ai-translate-tts.check.ts
 *
 * Asserts each request (host, auth, body) and answer mapping: DeepL free/pro
 * host, target codes, batching of long text; Google Translation format=text;
 * the local dev service; ElevenLabs/Azure/Google voices by gender, SSML
 * escaping and rate, base64 audio, long text in pieces joined; the local XTTS
 * link; and errors as ProviderError without the key.
 */
import { DEEPL_BATCH, DEEPL_PIECE, deeplTarget, deeplTranslator, googleTranslator, localDevTranslator } from '../translators';
import { DEFAULT_VOICES, azureSsml, azureVoice, elevenLabsVoice, googleVoice, localDevVoice } from '../voices';
import { ProviderError, type TtsRequest } from '../types';
import { bytes, done, json, ok, rejects, stubFetch } from './stub';

const KEY = 'secret-key-xyz';
const body = (b: unknown) => JSON.parse(String(b)) as Record<string, unknown>;

async function deepl(): Promise<void> {
  const { fetch, calls } = stubFetch([json({ translations: [{ detected_source_language: 'EN', text: 'Hola mundo.' }] })]);
  const out = await deeplTranslator(`${KEY}:fx`, fetch).translate('Hello world.', 'es', 'en');
  const b = body(calls[0].body);
  ok('deepl: free key -> api-free host', calls[0].url === 'https://api-free.deepl.com/v2/translate');
  ok('deepl: DeepL-Auth-Key header', calls[0].headers.authorization === `DeepL-Auth-Key ${KEY}:fx`);
  ok('deepl: body text[] + upper-case codes', Array.isArray(b.text) && b.target_lang === 'ES' && b.source_lang === 'EN');
  ok('deepl: answer text', out === 'Hola mundo.');
  ok('deepl: targets with variants', deeplTarget('en') === 'EN-US' && deeplTarget('pt') === 'PT-BR' && deeplTarget('de') === 'DE');
  const sentence = 'This is one sentence of a long transcript. ';
  const long = sentence.repeat(Math.ceil((DEEPL_PIECE * (DEEPL_BATCH + 2)) / sentence.length));
  const many = stubFetch([(c) => json({ translations: (body(c.body).text as string[]).map(() => ({ text: 'x' })) }), (c) => json({ translations: (body(c.body).text as string[]).map(() => ({ text: 'y' })) })]);
  const joined = await deeplTranslator(KEY, many.fetch).translate(long, 'fr');
  const first = body(many.calls[0].body).text as string[];
  ok('deepl: pro host, long text split into batches', many.calls[0].url === 'https://api.deepl.com/v2/translate' && many.calls.length === 2 && first.length === DEEPL_BATCH && first.every((p) => p.length <= DEEPL_PIECE));
  ok('deepl: no source -> no source_lang', !('source_lang' in body(many.calls[0].body)));
  ok('deepl: pieces joined in order', joined.startsWith('x x') && joined.endsWith('y'));
  const bad = stubFetch([json({ message: 'Quota exceeded' }, 456)]);
  const e = await rejects(deeplTranslator(KEY, bad.fetch).translate('Hi', 'de'));
  ok('deepl: quota -> ProviderError(456), no key', e instanceof ProviderError && e.status === 456 && /Quota/.test(e.message) && !e.message.includes(KEY));
}

async function google(): Promise<void> {
  const { fetch, calls } = stubFetch([json({ data: { translations: [{ translatedText: 'Bonjour & salut' }] } })]);
  const out = await googleTranslator(KEY, fetch).translate('Hello & hi', 'fr', 'en');
  const b = body(calls[0].body);
  ok('google translate: v2 URL with key param', calls[0].url === `https://translation.googleapis.com/language/translate/v2?key=${KEY}`);
  ok('google translate: format=text (no HTML escaping), q[], target, source', b.format === 'text' && Array.isArray(b.q) && b.target === 'fr' && b.source === 'en');
  ok('google translate: answer', out === 'Bonjour & salut');
  const empty = stubFetch([json({ data: { translations: [] } })]);
  ok('google translate: empty answer -> ProviderError', (await rejects(googleTranslator(KEY, empty.fetch).translate('a', 'de'))) instanceof ProviderError);
}

async function localDevTranslate(): Promise<void> {
  const { fetch, calls } = stubFetch([json({ translatedText: 'Hallo' })]);
  const out = await localDevTranslator('http://localhost:5003', fetch).translate('Hello', 'de');
  const b = body(calls[0].body);
  ok('local-dev translate: POST /translate, old body shape', calls[0].url === 'http://localhost:5003/translate' && b.targetLanguage === 'de' && b.sourceLanguage === 'en' && out === 'Hallo');
  const already = stubFetch([json({ translatedText: 'x' })]);
  await localDevTranslator('http://h/translate', already.fetch).translate('a', 'b');
  ok('local-dev translate: URL already ending /translate kept', already.calls[0].url === 'http://h/translate');
}

const req = (over: Partial<TtsRequest> = {}): TtsRequest => ({ text: 'Hello there.', voiceId: 'jenny', gender: 'female', speed: 1, ...over });

async function elevenlabs(): Promise<void> {
  const { fetch, calls } = stubFetch([bytes(Buffer.from('MP3A')), bytes(Buffer.from('MP3B'))]);
  const long = 'A sentence that is fairly long. '.repeat(200);
  const r = await elevenLabsVoice(KEY, '', DEFAULT_VOICES.elevenlabs, fetch).synthesize(req({ text: long, gender: 'male', speed: 2 }));
  const b = body(calls[0].body);
  ok('elevenlabs: male voice in path, mp3 output', calls[0].url === `https://api.elevenlabs.io/v1/text-to-speech/${DEFAULT_VOICES.elevenlabs.male}?output_format=mp3_44100_128`);
  ok('elevenlabs: xi-api-key + default model + speed clamped', calls[0].headers['xi-api-key'] === KEY && b.model_id === 'eleven_multilingual_v2' && (b.voice_settings as { speed: number }).speed === 1.2);
  ok('elevenlabs: long text in two pieces, audio joined', calls.length === 2 && r.kind === 'bytes' && r.audio.toString() === 'MP3AMP3B' && r.ext === '.mp3');
  const bad = stubFetch([json({ detail: 'invalid_api_key' }, 401)]);
  const e = await rejects(elevenLabsVoice(KEY, '', DEFAULT_VOICES.elevenlabs, bad.fetch).synthesize(req()));
  ok('elevenlabs: 401 -> ProviderError', e instanceof ProviderError && e.status === 401 && /invalid_api_key/.test(e.message));
}

async function azure(): Promise<void> {
  const { fetch, calls } = stubFetch([bytes(Buffer.from('AZ'))]);
  const r = await azureVoice(KEY, 'westeurope', { female: 'de-DE-KatjaNeural', male: 'm' }, fetch).synthesize(req({ text: 'Tom & <Jerry>', speed: 1.2, language: 'de' }));
  const ssml = String(calls[0].body);
  ok('azure: regional endpoint + subscription key + mp3 format', calls[0].url === 'https://westeurope.tts.speech.microsoft.com/cognitiveservices/v1' && calls[0].headers['ocp-apim-subscription-key'] === KEY && calls[0].headers['x-microsoft-outputformat'] === 'audio-24khz-48kbitrate-mono-mp3' && calls[0].headers['content-type'] === 'application/ssml+xml');
  ok('azure: SSML voice, locale, rate, escaped text', ssml.includes('name="de-DE-KatjaNeural"') && ssml.includes('xml:lang="de-DE"') && ssml.includes('rate="+20%"') && ssml.includes('Tom &amp; &lt;Jerry&gt;'));
  ok('azure: audio bytes', r.kind === 'bytes' && r.audio.toString() === 'AZ');
  ok('azure: slower speed is negative rate', azureSsml('a', 'v', 0.9).includes('rate="-10%"'));
}

async function googleTts(): Promise<void> {
  const { fetch, calls } = stubFetch([json({ audioContent: Buffer.from('GOOG').toString('base64') })]);
  const r = await googleVoice(KEY, DEFAULT_VOICES.google, fetch).synthesize(req({ gender: 'male', language: 'es', speed: 1.1 }));
  const b = body(calls[0].body) as { voice: Record<string, string>; audioConfig: Record<string, unknown>; input: { text: string } };
  ok('google tts: synthesize URL with key', calls[0].url === `https://texttospeech.googleapis.com/v1/text:synthesize?key=${KEY}`);
  ok('google tts: no named voice -> language + gender', b.voice.languageCode === 'es-ES' && b.voice.ssmlGender === 'MALE' && !('name' in b.voice));
  ok('google tts: MP3 + speaking rate', b.audioConfig.audioEncoding === 'MP3' && b.audioConfig.speakingRate === 1.1 && b.input.text === 'Hello there.');
  ok('google tts: base64 decoded', r.kind === 'bytes' && r.audio.toString() === 'GOOG');
  const named = stubFetch([json({ audioContent: 'AA==' })]);
  await googleVoice(KEY, { female: 'en-GB-Neural2-A', male: '' }, named.fetch).synthesize(req());
  const nb = body(named.calls[0].body) as { voice: Record<string, string> };
  ok('google tts: named voice carries its locale', nb.voice.name === 'en-GB-Neural2-A' && nb.voice.languageCode === 'en-GB');
}

async function localDevTts(): Promise<void> {
  const { fetch, calls } = stubFetch([json({ success: true, audioUrl: 'http://localhost:5001/audio/abc.wav', duration: 3.5, fileSize: 1000 })]);
  const r = await localDevVoice('http://localhost:5001/', fetch).synthesize(req({ voiceId: 'james', speed: 0.9 }));
  const b = body(calls[0].body);
  ok('local-dev tts: POST /generate with Cue voice id', calls[0].url === 'http://localhost:5001/generate' && b.voiceId === 'james' && b.speed === 0.9);
  ok('local-dev tts: link + extension + duration', r.kind === 'url' && r.url.endsWith('abc.wav') && r.ext === '.wav' && r.duration === 3.5);
  const fail = stubFetch([json({ success: false, message: 'GPU out of memory' })]);
  const e = await rejects(localDevVoice('http://x', fail.fetch).synthesize(req()));
  ok('local-dev tts: success=false -> ProviderError', e instanceof ProviderError && /GPU/.test(e.message));
}

async function main(): Promise<void> {
  await deepl();
  await google();
  await localDevTranslate();
  await elevenlabs();
  await azure();
  await googleTts();
  await localDevTts();
  done();
}

void main();
