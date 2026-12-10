/**
 * Speech-to-text adapters against stubbed HTTP (services/aiProviders/transcribers.ts).
 *   run: npx tsx src/services/aiProviders/__checks__/ai-transcribers.check.ts
 *
 * For each provider: the request it sends (URL, auth header, options for word
 * times and speakers, language or detection) and how its answer maps to the
 * editor's transcript shape (words with start/end in seconds, confidence,
 * "Speaker N" when the provider tells who spoke). Errors become ProviderError
 * with the provider's message and never the key.
 */
import { assemblyTranscriber, deepgramTranscriber, localTranscriber, openAiTranscriber } from '../transcribers';
import { ProviderError } from '../types';
import { done, json, ok, rejects, stubFetch } from './stub';

const KEY = 'secret-key-xyz';
const audio = Buffer.from('RIFFfakeaudio');
const readFile = async () => audio;
const noSleep = async () => undefined;

async function local(): Promise<void> {
  const { fetch, calls } = stubFetch([json({ success: true, transcript: { language: 'en', duration: 2.5, words: [{ start: 0, end: 0.4, text: 'Hello', confidence: 0.91 }, { start: 0.5, end: 'bad', text: 'x' }, { start: 0.5, end: 0.9, text: 'world.' }] } })]);
  const t = await localTranscriber('http://localhost:5002/', { fetch }).transcribe({ file: '/tmp/a.wav', language: 'en', recordingId: 'r1' });
  const body = JSON.parse(String(calls[0].body)) as Record<string, unknown>;
  ok('local: POST /transcribe with the file path', calls[0].url === 'http://localhost:5002/transcribe' && calls[0].method === 'POST' && body.audio_path === '/tmp/a.wav' && body.language === 'en' && body.recording_id === 'r1');
  ok('local: words kept, broken one dropped', t.words.length === 2 && t.words[0].confidence === 0.91 && t.fullText === 'Hello world.' && t.duration === 2.5);
  const down = stubFetch([json({ success: false, error: 'model crashed' }, 500)]);
  const e = await rejects(localTranscriber('http://x', down).transcribe({ file: '/a' }));
  ok('local: failure -> ProviderError', e instanceof ProviderError && /model crashed/.test(e.message));
  const refused = await rejects(localTranscriber('http://x', { fetch: async () => { throw new Error('ECONNREFUSED'); } }).transcribe({ file: '/a' }));
  ok('local: unreachable -> ProviderError saying so', refused instanceof ProviderError && /cannot reach/.test(refused.message));
}

async function deepgram(): Promise<void> {
  const answer = {
    metadata: { duration: 3.21 },
    results: { channels: [{ detected_language: 'es', alternatives: [{ transcript: 'hola que tal', words: [
      { word: 'hola', punctuated_word: 'Hola,', start: 0.1, end: 0.4, confidence: 0.99, speaker: 1 },
      { word: 'que', punctuated_word: 'que', start: 0.5, end: 0.7, confidence: 0.8, speaker: 0 },
      { word: 'tal', punctuated_word: 'tal?', start: 0.7, end: 0.95, confidence: 0.85, speaker: 1 },
    ] }] }] },
  };
  const { fetch, calls } = stubFetch([json(answer)]);
  const t = await deepgramTranscriber(KEY, 'nova-3', { fetch, readFile, sleep: noSleep }).transcribe({ file: '/tmp/take.flac' });
  const url = new URL(calls[0].url);
  ok('deepgram: POST /v1/listen with diarize + smart_format + model', url.origin + url.pathname === 'https://api.deepgram.com/v1/listen' && url.searchParams.get('diarize') === 'true' && url.searchParams.get('smart_format') === 'true' && url.searchParams.get('model') === 'nova-3');
  ok('deepgram: kept out of its Model Improvement Program (mip_opt_out)', url.searchParams.get('mip_opt_out') === 'true');
  ok('deepgram: no language -> detect_language', url.searchParams.get('detect_language') === 'true' && !url.searchParams.has('language'));
  ok('deepgram: Token auth + audio content type + raw bytes', calls[0].headers.authorization === `Token ${KEY}` && calls[0].headers['content-type'] === 'audio/flac' && (calls[0].body as Uint8Array).length === audio.length);
  ok('deepgram: punctuated words, seconds, confidence', t.words.map((w) => w.text).join(' ') === 'Hola, que tal?' && t.words[0].start === 0.1 && t.words[1].confidence === 0.8);
  ok('deepgram: speakers by first appearance', t.words[0].speaker === 'Speaker 1' && t.words[1].speaker === 'Speaker 2' && t.words[2].speaker === 'Speaker 1');
  ok('deepgram: detected language + duration', t.language === 'es' && t.duration === 3.21);
  const withLang = stubFetch([json(answer)]);
  await deepgramTranscriber(KEY, '', { fetch: withLang.fetch, readFile, sleep: noSleep }).transcribe({ file: '/a.wav', language: 'fr' });
  const u2 = new URL(withLang.calls[0].url);
  ok('deepgram: language given -> language=, default model', u2.searchParams.get('language') === 'fr' && !u2.searchParams.has('detect_language') && u2.searchParams.get('model') === 'nova-3');
  const bad = stubFetch([json({ err_code: 'INVALID_AUTH', err_msg: 'Invalid credentials.' }, 401)]);
  const e = await rejects(deepgramTranscriber(KEY, '', { fetch: bad.fetch, readFile, sleep: noSleep }).transcribe({ file: '/a.wav' }));
  ok('deepgram: 401 -> ProviderError(401) with message, no key', e instanceof ProviderError && e.status === 401 && /Invalid credentials/.test(e.message) && !e.message.includes(KEY));
}

async function assembly(): Promise<void> {
  const finished = { id: 'tx1', status: 'completed', language_code: 'en_us', audio_duration: 12, words: [
    { text: 'Welcome', start: 250, end: 700, confidence: 0.97, speaker: 'B' },
    { text: 'back.', start: 700, end: 1100, confidence: 0.9, speaker: 'B' },
    { text: 'Thanks!', start: 1500, end: 1900, confidence: 0.95, speaker: 'A' },
  ] };
  const { fetch, calls } = stubFetch([
    json({ upload_url: 'https://cdn.assemblyai.com/upload/abc' }),
    json({ id: 'tx1', status: 'queued' }),
    json({ id: 'tx1', status: 'processing' }),
    json(finished),
  ]);
  let slept = 0;
  const t = await assemblyTranscriber(KEY, '', { fetch, readFile, sleep: async () => { slept++; } }).transcribe({ file: '/a.flac' });
  ok('assemblyai: upload bytes with key header', calls[0].url === 'https://api.assemblyai.com/v2/upload' && calls[0].headers.authorization === KEY && (calls[0].body as Uint8Array).length === audio.length);
  const req = JSON.parse(String(calls[1].body)) as Record<string, unknown>;
  ok('assemblyai: transcript asks for speakers + language detection', calls[1].url === 'https://api.assemblyai.com/v2/transcript' && req.audio_url === 'https://cdn.assemblyai.com/upload/abc' && req.speaker_labels === true && req.language_detection === true && !('speech_model' in req));
  ok('assemblyai: polls until completed', calls[2].url.endsWith('/v2/transcript/tx1') && calls.length === 4 && slept === 1);
  ok('assemblyai: ms -> seconds', t.words[0].start === 0.25 && t.words[2].end === 1.9);
  ok('assemblyai: speakers B,A -> Speaker 1,2', t.words[0].speaker === 'Speaker 1' && t.words[2].speaker === 'Speaker 2');
  ok('assemblyai: language en_us -> en, duration', t.language === 'en' && t.duration === 12);
  const failed = stubFetch([json({ upload_url: 'u' }), json({ id: 'x' }), json({ id: 'x', status: 'error', error: 'Audio file is too short' })]);
  const e = await rejects(assemblyTranscriber(KEY, 'best', { fetch: failed.fetch, readFile, sleep: noSleep }).transcribe({ file: '/a', language: 'de' }));
  const req2 = JSON.parse(String(failed.calls[1].body)) as Record<string, unknown>;
  ok('assemblyai: language + speech_model passed when set', req2.language_code === 'de' && req2.speech_model === 'best' && !('language_detection' in req2));
  ok('assemblyai: status error -> ProviderError', e instanceof ProviderError && /too short/.test(e.message));
}

async function openai(): Promise<void> {
  const { fetch, calls } = stubFetch([json({ language: 'english', duration: 4.2, text: 'Hi there', words: [{ word: 'Hi', start: 0, end: 0.3 }, { word: 'there', start: 0.35, end: 0.8 }] })]);
  const t = await openAiTranscriber(KEY, 'whisper-1', { fetch, readFile, sleep: noSleep }).transcribe({ file: '/tmp/piece-0.wav' });
  const form = calls[0].body as FormData;
  ok('openai: POST transcriptions with Bearer', calls[0].url === 'https://api.openai.com/v1/audio/transcriptions' && calls[0].headers.authorization === `Bearer ${KEY}`);
  ok('openai: verbose_json + word timestamps + model', form.get('response_format') === 'verbose_json' && form.get('timestamp_granularities[]') === 'word' && form.get('model') === 'whisper-1' && form.get('language') === null);
  const file = form.get('file') as File;
  ok('openai: file sent with its name', file instanceof Blob && file.name === 'piece-0.wav' && file.size === audio.length);
  ok('openai: words mapped, language name -> code', t.words.length === 2 && t.words[1].text === 'there' && t.language === 'en' && t.duration === 4.2 && !t.words[0].speaker);
  const tooBig = stubFetch([json({ error: { message: 'Maximum content size limit exceeded' } }, 413)]);
  const e = await rejects(openAiTranscriber(KEY, '', { fetch: tooBig.fetch, readFile, sleep: noSleep }).transcribe({ file: '/a.wav', language: 'en' }));
  ok('openai: error message read from error.message', e instanceof ProviderError && e.status === 413 && /size limit/.test(e.message));
  ok('openai: language passed when given', (tooBig.calls[0].body as FormData).get('language') === 'en');
}

async function main(): Promise<void> {
  await local();
  await deepgram();
  await assembly();
  await openai();
  done();
}

void main();
