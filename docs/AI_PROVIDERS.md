# AI providers: transcription, translation, AI voices

_Written 2026-11-27. Prices are list prices as remembered at writing time and marked "check"; confirm on each vendor's pricing page before launch._

Cue runs three speech features and audio enhance through one provider layer in the backend (`backend/src/services/aiProviders/`). Each feature picks its provider from env; every provider sits behind the same interface, so switching is one env change and a restart.

| Feature | Env var | Options | Default |
|---|---|---|---|
| Transcription (speech to text) | `TRANSCRIBE_PROVIDER` | `local`, `deepgram`, `assemblyai`, `openai` | `local` |
| Translation | `TRANSLATE_PROVIDER` | `deepl`, `google-cloud`, `local-dev` | `local-dev` |
| AI voices (text to speech) | `TTS_PROVIDER` | `elevenlabs`, `azure`, `google`, `local-dev` | `local-dev` |
| Audio enhance (Library > session > Enhance audio) | `ENHANCE_PROVIDER` | `local`, `auphonic` | `local` |
| AI avatar videos (Library > Avatar) | `AVATAR_PROVIDER` | `none`, `tavus` | `none` (off) |

## How it behaves

- **Missing key**: the feature shows the calm grey "… is not set up on this server yet." line (shared `NotSetUp` component), routes answer 503 with `code: 'ai-unavailable'`, nothing is red. The server logs one warning at start naming the env var to set.
- **Licence guard**: with `NODE_ENV=production`, `TRANSLATE_PROVIDER=local-dev` and `TTS_PROVIDER=local-dev` are refused (they are also the defaults, so an unconfigured production server refuses them too). Start-up logs a warning; the features show "not set up". Local Whisper (`TRANSCRIBE_PROVIDER=local`) stays allowed: faster-whisper and the Whisper weights are MIT.
- **Where to see it**: start-up log line `AI providers: transcribe=…, translate=…, tts=…`; `GET /health` has a `providers` block (id, label, ready, reason, local model size; never keys); Settings > AI services shows one row per feature (`GET /api/ai-providers`, signed in).
- **Transcript shape**: every provider returns the editor's shape: `{ language, words: [{ start, end, text, confidence, speaker? }], fullText, duration }`, times in seconds. Hosted diarization labels become `Speaker 1`, `Speaker 2`… in order of first speech (renamable in the editor, `utils/speakerNames.ts`). Studio takes are still transcribed per person's own track, so their speaker is the person's name whatever the provider.
- **Long files**: `local` and `openai` get ~5 minute WAV pieces cut at pauses (`transcribeLong.ts`; OpenAI also because of its 25 MB limit). `deepgram` and `assemblyai` get the whole take once, as 16 kHz mono FLAC, so speaker labels stay consistent across the hour.
- **Long text**: translation and TTS cut text at sentence ends into pieces each API accepts and join the results (MP3 pieces are concatenated).
- Checks (stubbed HTTP, no keys, no network): `backend/src/services/aiProviders/__checks__/ai-provider-config.check.ts`, `ai-transcribers.check.ts`, `ai-translate-tts.check.ts`.

## Transcription

| Option | Env | Licence | Cost (check) | Quality notes |
|---|---|---|---|---|
| `local` faster-whisper | `TRANSCRIPTION_API_URL`; in the Python service `WHISPER_MODEL=small\|medium\|large-v3` (`large` = large-v3) | MIT (code and weights) | Your compute. CPU `small`: ~free but slow and weaker. GPU `large-v3` (e.g. one L4/A10G, ~$0.50–1.00/h rented, roughly 20–50x real time): about $0.02–0.05 per audio hour at good utilisation, plus idle time | Word timestamps, no diarization (not needed for studio takes, which are per person). `large-v3` is close to the best hosted accuracy; `small` misses names and quiet speech |
| `deepgram` (Nova-3) | `DEEPGRAM_API_KEY`, `DEEPGRAM_MODEL` (default `nova-3`) | Commercial API, paid per use | ~$0.26/h pre-recorded (~$0.0043/min), diarization may be an add-on (check) | Fast, good diarization, smart formatting, language detection |
| `assemblyai` (Universal) | `ASSEMBLYAI_API_KEY`, `ASSEMBLYAI_SPEECH_MODEL` (empty = their default) | Commercial API | ~$0.15–0.37/h depending on model; speaker labels may cost extra (check) | Strong accuracy and diarization; async (upload, then polled every 3 s) |
| `openai` (`whisper-1`) | `OPENAI_API_KEY`, `OPENAI_TRANSCRIBE_MODEL` (default `whisper-1`) | Commercial API | ~$0.36/h ($0.006/min) | Word timestamps only with `whisper-1` (verbose_json); no diarization; 25 MB per request |

## Translation

| Option | Env | Licence | Cost (check) | Quality notes |
|---|---|---|---|---|
| `deepl` | `DEEPL_API_KEY` (keys ending `:fx` use the Free API host) | Commercial API (Pro recommended for production; check the Free tier terms) | Pro: ~€4.99/month + ~€20–25 per 1M characters; Free: 500k chars/month | Best fluency for European languages; fewer languages than Google |
| `google-cloud` (Translation v2 Basic) | `GOOGLE_CLOUD_API_KEY` | Commercial API | ~$20 per 1M characters, first 500k/month free | Widest language list; plain text mode (no HTML escaping) |
| `local-dev` | `TRANSLATION_SERVICE_URL` | **Not licensed for commercial use**: `deep_translator` calls Google's unofficial web endpoint (against Google's terms, can be blocked any time) | Free | Development only. **Refused in production.** |

An hour of speech is roughly 9,000 words, about 50,000 characters: ~$1 per hour per language on either hosted option.

## AI voices (text to speech)

| Option | Env | Licence | Cost (check) | Quality notes |
|---|---|---|---|---|
| `elevenlabs` | `ELEVENLABS_API_KEY`, `ELEVENLABS_MODEL` (default `eleven_multilingual_v2`) | Commercial use on paid plans | Credit plans, roughly $0.10–0.30 per 1k characters depending on plan (~$5–15 per hour of speech) | Most natural voices, many languages with one voice |
| `azure` (AI Speech, neural) | `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` | Commercial API | ~$15–16 per 1M characters (~$0.80 per hour of speech) | Good quality, cheap; default voices are the multilingual Ava/Andrew so one voice speaks any target language |
| `google` (Cloud TTS) | `GOOGLE_CLOUD_API_KEY` | Commercial API | Neural2/WaveNet ~$16 per 1M characters; Studio voices ~$160 per 1M | Picks a voice by language and gender unless one is named |
| `local-dev` Coqui XTTS v2 | `TTS_SERVICE_URL` | **Coqui Public Model License: non-commercial only** (Coqui shut down; no commercial licence can be bought) | Free (GPU recommended) | Development only. **Refused in production.** |

Voices: Cue's own list (Jenny, James, …) maps by gender to one female and one male voice per hosted provider. Override with `TTS_VOICE_FEMALE` / `TTS_VOICE_MALE` (an ElevenLabs voice id, an Azure voice name such as `en-US-JennyNeural`, or a Google voice name such as `en-US-Neural2-F`).

## Audio enhance

| Option | Env | Licence | Cost (check) | Quality notes |
|---|---|---|---|---|
| `local` (ffmpeg on the backend) | none | ffmpeg (LGPL/GPL build) and the RNNoise `bd` model (not subject to copyright, `backend/assets/rnnoise/SOURCE.txt`) | Your CPU: each voice runs the Studio sound chain (about two minutes of one core per hour of sound) plus a few quick mixing passes | Per voice: RNNoise noise removal, hiss reduction, echo reduction, de-ess, voice EQ, gentle compression, every voice brought to the same level; the mix to -16 or -14 LUFS at -1 dBTP. Measured on synthetic voices (`services/audioEnhance/__checks__/enhance-plan.check.ts`): speakers 23 dB apart -> 0.1 dB; a noisy guest's speech over their noise 12.9 -> 26.3 dB; master on target within 0.3 LU |
| `auphonic` | `AUPHONIC_API_KEY` | Commercial API | Credits per hour of audio (roughly $11/month for 9 h, pay-as-you-go also; check) | Their leveler, noise and hum reduction, filtering and loudness target; gets one mixed file (no per-speaker levelling before the mix) and the FLAC comes back; the production is deleted on their side after. Never run against the real API yet (checked with a stubbed fetch, `ai-enhance.check.ts`) |

Local is the default and fine for launch; a hosted option is there for quality comparisons or if the backend CPU becomes the limit. Adding another (Dolby.io, Adobe Podcast when it has an API) is one adapter in `services/aiProviders/enhancers.ts`.

## Recommendation for launch

1. **Transcription**: `deepgram` (Nova-3) to start: no GPU to run, diarization for uploaded files, about $0.26 per hour. Move to self-hosted **faster-whisper `large-v3` on a GPU** (`TRANSCRIBE_PROVIDER=local`, `WHISPER_MODEL=large-v3`, `WHISPER_DEVICE=cuda`) once volume makes an always-on GPU cheaper than per-hour pricing (roughly past a few hundred hours a month). Do not launch on CPU `small`.
2. **Translation**: `deepl` (Pro) for quality in the main creator languages; `google-cloud` if wide language coverage matters more. Either is about $1 per hour of speech per language.
3. **AI voices**: `azure` neural (multilingual voices) as the licensed, low-cost default for dubbing; `elevenlabs` if voice quality is a selling point and the plan price allows it.

Keys the owner needs to add for that setup: `DEEPGRAM_API_KEY`, `DEEPL_API_KEY`, `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION`, with `TRANSCRIBE_PROVIDER=deepgram`, `TRANSLATE_PROVIDER=deepl`, `TTS_PROVIDER=azure`.

## Privacy note

Hosted providers receive the audio or text of the take. Before switching, list the chosen vendors as sub-processors in the privacy policy and `docs/legal/DATA_RETENTION.md`, and turn off vendor-side retention or model training where the vendor allows it (Deepgram and AssemblyAI offer it by account setting or contract; check each).

## AI avatar videos

Off by default (`AVATAR_PROVIDER=none`): Library > Avatar shows "AI avatars are not set up on this server yet." There is no local or fake avatar provider. Research, recommendation and design: `docs/AI_AVATARS.md`.

| Option | Env | Licence | Cost (check) | Quality notes |
|---|---|---|---|---|
| `tavus` | `TAVUS_API_KEY` | Commercial API; paid plans carry no watermark; outputs usable commercially per their terms (OWNER-CONFIRM) | Plans: Starter $22/mo (5 video min), Builder $59/mo (15 min), Growth $397/mo (50 min); overage not published (OWNER-CONFIRM) | Own replica from about a 1-2 min clip that starts with a spoken consent statement; speaks in the person's cloned voice or lip-syncs Cue's AI voice audio; stock replicas; hard delete of replicas and videos |

