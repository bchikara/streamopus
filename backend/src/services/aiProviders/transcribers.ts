import fs from 'fs/promises';
import path from 'path';
import type { Transcript } from '../../types/services';
import { buildTranscript, isRecord, languageCode, num, readJson, serviceHeaders, speakerLabeler, str, type RawWord } from './shared';
import { ProviderError, type Fetcher, type Sleeper, type TranscribeInput, type Transcriber } from './types';

/**
 * Speech to text, one adapter per provider, all answering the editor's
 * transcript shape: words with start/end in seconds, confidence, and
 * `speaker` ("Speaker 1"...) when the provider tells who spoke.
 *
 *   local       transcription-service (faster-whisper) on TRANSCRIPTION_API_URL; reads the file path
 *   deepgram    POST https://api.deepgram.com/v1/listen (audio bytes, diarize=true)
 *   assemblyai  POST /v2/upload, POST /v2/transcript (speaker_labels), poll GET /v2/transcript/:id
 *   openai      POST https://api.openai.com/v1/audio/transcriptions (verbose_json, word timestamps; 25 MB per file)
 */

export interface TranscriberDeps {
  fetch: Fetcher;
  sleep: Sleeper;
  readFile: (file: string) => Promise<Buffer>;
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MIME: Record<string, string> = {
  '.wav': 'audio/wav', '.flac': 'audio/flac', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4',
  '.webm': 'audio/webm', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.mov': 'video/quicktime', '.aac': 'audio/aac',
};
export const mimeOf = (file: string): string => MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
const timeout = (input: TranscribeInput) => AbortSignal.timeout(input.timeoutMs ?? DEFAULT_TIMEOUT_MS);
export const defaultReadFile = (file: string): Promise<Buffer> => fs.readFile(file);

/** Words from the local service's transcript (already in the editor's shape); bad entries dropped. */
export function fromLocal(body: unknown): Transcript {
  const t = isRecord(body) && isRecord(body.transcript) ? body.transcript : null;
  if (!t) throw new ProviderError('local', undefined, 'answer had no transcript');
  const words: RawWord[] = (Array.isArray(t.words) ? t.words : []).flatMap((w): RawWord[] => {
    if (!isRecord(w)) return [];
    const start = num(w.start); const end = num(w.end); const text = str(w.text);
    return start === undefined || end === undefined || text === undefined ? [] : [{ start, end, text, confidence: num(w.confidence), speaker: str(w.speaker) }];
  });
  return buildTranscript(str(t.language) ?? 'en', words, num(t.duration));
}

export function localTranscriber(baseUrl: string, deps: Pick<TranscriberDeps, 'fetch'>, secret?: string): Transcriber {
  const root = baseUrl.replace(/\/$/, '');
  return {
    id: 'local', label: 'Local Whisper (faster-whisper)', mode: 'pieces',
    async transcribe(input) {
      let res: Response;
      try {
        res = await deps.fetch(`${root}/transcribe`, {
          method: 'POST',
          headers: serviceHeaders(secret),
          body: JSON.stringify({ audio_path: input.file, language: input.language ?? null, recording_id: input.recordingId ?? null }),
          signal: timeout(input),
        });
      } catch (error) {
        throw new ProviderError('local', undefined, `cannot reach the transcription service at ${root} (${(error as Error).message})`);
      }
      const body = await readJson('local', res);
      if (isRecord(body) && body.success === false) throw new ProviderError('local', res.status, str(body.error) ?? 'transcription failed');
      return fromLocal(body);
    },
  };
}

/** Deepgram's pre-recorded answer -> transcript (punctuated words, speakers by first appearance). */
export function fromDeepgram(body: unknown, asked?: string): Transcript {
  const results = isRecord(body) && isRecord(body.results) ? body.results : null;
  const channel = results && Array.isArray(results.channels) && isRecord(results.channels[0]) ? results.channels[0] : null;
  const alt = channel && Array.isArray(channel.alternatives) && isRecord(channel.alternatives[0]) ? channel.alternatives[0] : null;
  if (!alt) throw new ProviderError('deepgram', undefined, 'answer had no transcript');
  const label = speakerLabeler();
  const words: RawWord[] = (Array.isArray(alt.words) ? alt.words : []).flatMap((w): RawWord[] => {
    if (!isRecord(w)) return [];
    const start = num(w.start); const end = num(w.end); const text = str(w.punctuated_word) ?? str(w.word);
    return start === undefined || end === undefined || !text ? [] : [{ start, end, text, confidence: num(w.confidence), speaker: label(w.speaker) }];
  });
  const meta = isRecord(body) && isRecord(body.metadata) ? body.metadata : {};
  return buildTranscript(languageCode(asked ?? str(channel?.detected_language)), words, num(meta.duration));
}

export function deepgramTranscriber(apiKey: string, model: string, deps: TranscriberDeps): Transcriber {
  return {
    id: 'deepgram', label: 'Deepgram', mode: 'whole',
    async transcribe(input) {
      // mip_opt_out: kept out of Deepgram's Model Improvement Program, so the audio never trains its models (docs/legal/AI_NO_TRAINING.md).
      const q = new URLSearchParams({ model: model || 'nova-3', smart_format: 'true', punctuate: 'true', diarize: 'true', mip_opt_out: 'true' });
      if (input.language) q.set('language', input.language); else q.set('detect_language', 'true');
      const audio = await deps.readFile(input.file);
      const res = await deps.fetch(`https://api.deepgram.com/v1/listen?${q.toString()}`, {
        method: 'POST',
        headers: { authorization: `Token ${apiKey}`, 'content-type': mimeOf(input.file) },
        body: new Uint8Array(audio),
        signal: timeout(input),
      });
      return fromDeepgram(await readJson('deepgram', res), input.language);
    },
  };
}

/** AssemblyAI's finished transcript -> transcript (times come in milliseconds). */
export function fromAssembly(body: unknown): Transcript {
  if (!isRecord(body)) throw new ProviderError('assemblyai', undefined, 'answer had no transcript');
  const label = speakerLabeler();
  const words: RawWord[] = (Array.isArray(body.words) ? body.words : []).flatMap((w): RawWord[] => {
    if (!isRecord(w)) return [];
    const start = num(w.start); const end = num(w.end); const text = str(w.text);
    return start === undefined || end === undefined || !text ? [] : [{ start: start / 1000, end: end / 1000, text, confidence: num(w.confidence), speaker: label(w.speaker) }];
  });
  return buildTranscript(languageCode(str(body.language_code)), words, num(body.audio_duration));
}

const ASSEMBLY = 'https://api.assemblyai.com/v2';
const ASSEMBLY_POLL_MS = 3000;

export function assemblyTranscriber(apiKey: string, speechModel: string, deps: TranscriberDeps): Transcriber {
  const headers = { authorization: apiKey };
  const call = async (url: string, init: RequestInit) => readJson('assemblyai', await deps.fetch(url, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } }));
  return {
    id: 'assemblyai', label: 'AssemblyAI', mode: 'whole',
    async transcribe(input) {
      const audio = await deps.readFile(input.file);
      const up = await call(`${ASSEMBLY}/upload`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(audio) });
      const audioUrl = isRecord(up) ? str(up.upload_url) : undefined;
      if (!audioUrl) throw new ProviderError('assemblyai', undefined, 'upload gave no url');
      const job = await call(`${ASSEMBLY}/transcript`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          audio_url: audioUrl, speaker_labels: true, punctuate: true, format_text: true,
          ...(input.language ? { language_code: input.language } : { language_detection: true }),
          ...(speechModel ? { speech_model: speechModel } : {}),
        }),
      });
      const id = isRecord(job) ? str(job.id) : undefined;
      if (!id) throw new ProviderError('assemblyai', undefined, 'no transcript id');
      const deadline = Date.now() + (input.timeoutMs ?? 60 * 60 * 1000);
      for (;;) {
        const t = await call(`${ASSEMBLY}/transcript/${encodeURIComponent(id)}`, { method: 'GET' });
        const status = isRecord(t) ? str(t.status) : undefined;
        if (status === 'completed') return fromAssembly(t);
        if (status === 'error') throw new ProviderError('assemblyai', undefined, (isRecord(t) && str(t.error)) || 'transcription failed');
        if (Date.now() > deadline) throw new ProviderError('assemblyai', undefined, 'timed out waiting for the transcript');
        await deps.sleep(ASSEMBLY_POLL_MS);
      }
    },
  };
}

/** OpenAI's verbose_json answer -> transcript. No speakers: whisper-1 does not tell who spoke. */
export function fromOpenAi(body: unknown, asked?: string): Transcript {
  if (!isRecord(body)) throw new ProviderError('openai', undefined, 'answer had no transcript');
  const words: RawWord[] = (Array.isArray(body.words) ? body.words : []).flatMap((w): RawWord[] => {
    if (!isRecord(w)) return [];
    const start = num(w.start); const end = num(w.end); const text = str(w.word);
    return start === undefined || end === undefined || !text ? [] : [{ start, end, text }];
  });
  return buildTranscript(languageCode(asked ?? str(body.language)), words, num(body.duration));
}

export const OPENAI_MAX_BYTES = 25 * 1024 * 1024;

export function openAiTranscriber(apiKey: string, model: string, deps: TranscriberDeps): Transcriber {
  return {
    id: 'openai', label: 'OpenAI Whisper API', mode: 'pieces', maxUploadBytes: OPENAI_MAX_BYTES,
    async transcribe(input) {
      const audio = await deps.readFile(input.file);
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(audio)], { type: mimeOf(input.file) }), path.basename(input.file));
      form.append('model', model || 'whisper-1');
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'word');
      if (input.language) form.append('language', input.language);
      const res = await deps.fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST', headers: { authorization: `Bearer ${apiKey}` }, body: form, signal: timeout(input),
      });
      return fromOpenAi(await readJson('openai', res), input.language);
    },
  };
}
