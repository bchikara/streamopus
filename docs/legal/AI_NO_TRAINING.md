# "We never train AI models on your content": what it rests on

Written 2026-12-06 (tracker ux-ai-trust). The public line "We never train AI models on your content." appears in Settings > Privacy & data, Settings > AI services and on the pricing page (`frontend/components/tape/settings/NoTrainingNote.tsx`). **The wording is not final: owner and lawyer to confirm** (`docs/OWNER_ACTIONS.md` 4.17). This file lists every path by which Cue sends a creator's content to an AI system, and the provider setting that keeps it out of training. Nothing here has been confirmed with a vendor in writing yet; the "Confirm" column is the owner's to tick.

Why it matters: 69% of creators fear their content will be used to train AI without permission (Adobe, 2025; `reports/Creator tool user needs.md`). Zoom's 2023 terms change shows that vague training language alone forces public reversals.

## What "your content" covers

Recordings and their tracks, voices (including voice clones and their consent recordings), transcripts, translations, clips, edits, exports, titles and posts, comments pulled into the Engager, and meeting notes.

## Cue itself

Cue trains no model. No code path collects content into a training set; the only stored AI data is usage metering (`LlmUsage`: token counts and cost, no prompt text) and the AI activity log, which reads the workers' own rows.

## Every AI call path

| Path | Code | What is sent | Provider setting that keeps it out of training | Confirm |
|---|---|---|---|---|
| AI writing: titles, descriptions, chapters, show notes, repurposing, moment scoring, Publisher copy, Engager drafts, meeting notes and assistant, Ask the editor (edit suggestions) | `backend/src/services/llm/` (Anthropic Messages API, `api.anthropic.com`) | Transcript text, comment text | Anthropic's Commercial Terms: inputs and outputs of the API are not used to train models. No opt-in to any feedback or training programme. Sign the DPA. | [ ] 2.2 |
| Transcription, local (default) | `transcription-service/` (Whisper on Cue's own servers) | Audio | Runs on Cue's hosts; nothing leaves them. | n/a |
| Transcription, Deepgram | `services/aiProviders/transcribers.ts` | Whole take as FLAC | Every request sends `mip_opt_out=true` (Deepgram Model Improvement Program opt-out). Check pinned in `__checks__/ai-transcribers.check.ts`. | [ ] 2.3 |
| Transcription, AssemblyAI | same | Whole take | No per-request flag. Ask AssemblyAI in writing to exclude the account from model training before switching it on. | [ ] 2.3 |
| Transcription, OpenAI | same | 5-minute pieces | OpenAI API data is not used for training by default. Do not opt in to data sharing in the OpenAI org settings. | [ ] 2.3 |
| Translation, DeepL | `services/aiProviders/translators.ts` | Transcript text | DeepL API **Pro** does not use texts for training. API **Free** keys (`:fx`) may be: production refuses a `:fx` key (`config.ts trainingRefusal`, check in `ai-provider-config.check.ts`). | [ ] 2.4 |
| Translation, Google Cloud | same | Transcript text | Google Cloud Translation under the Cloud data processing terms: customer data is not used to train Google's models. | [ ] 2.4 |
| Translation, local-dev | `translation-service/` | Transcript text to Google's public translate endpoint | Unofficial endpoint, no terms at all. Refused in production (`LICENCE_BLOCKED`). Dev only. | n/a |
| AI voices, Azure Speech | `services/aiProviders/voices.ts` | Text | Microsoft does not use Azure Speech inputs to train its models. | [ ] 2.5 |
| AI voices, Google Cloud TTS | same | Text | Cloud data processing terms, as above. | [ ] 2.5 |
| AI voices, ElevenLabs | same | Text | ElevenLabs' standard terms let it use inputs to improve its services unless the account is under an agreement that excludes it (zero-retention or enterprise terms). **Do not switch ElevenLabs on in production until that is signed**; Azure is the recommended provider. | [ ] 2.5 |
| AI voices, local-dev | `tts-service/` (Coqui XTTS) | Text, and for its `/clone` endpoint a reference recording | Runs on Cue's hosts; refused in production for licence reasons. The backend never calls `/clone`; voice clones in the product go through `services/voiceClone/` and need recorded consent. | n/a |
| Audio enhance, Auphonic | `services/aiProviders/enhancers.ts` | Mixed take | Signal processing, not a trained-on-upload model; confirm Auphonic's terms exclude training and set the shortest file retention. | [ ] |
| AI avatars, Tavus | `services/aiProviders/avatars.ts` | A clip of the creator, with their consent statement | Training a model **of that person, for that person** is the feature (consent in `utils/avatarRules.ts`). Confirm Tavus does not use the clip to train its general models, and that deleting the avatar deletes the model (Cue calls delete). | [ ] |
| Voice clones | `services/voiceClone/` | Nothing yet: consent is recorded and stored; no clone is made at a provider | When a cloning provider is added it must be on terms that exclude training, and only voices with consent on file may be sent (`requireConsent`). | n/a |
| Product analytics (PostHog) | `services/analytics/` | Usage events, never recordings, transcripts or posts | Not AI training; listed for completeness (lawyer 4.8). | n/a |
| Error reports (Sentry) | `server.ts` | Stack traces; may include a short request path | Not AI training; keep "send default PII" off. | n/a |

## Rules for anyone adding a provider

1. Add a row here before the code lands, with the setting that keeps content out of training.
2. If a provider's free or default tier allows training, refuse that tier in production the way `trainingRefusal` refuses DeepL Free keys.
3. Add the vendor to the sub-processor list (OWNER_ACTIONS 4.14).
