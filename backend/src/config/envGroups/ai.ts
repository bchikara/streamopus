import { IS_PROD } from './mode';
import { bool, num, optional, required } from '../envReaders';

/** AI providers and billing. One part of config/env.ts (the DEPLOY.md table group of the same name). */
export interface AiEnv {
  /** TRANSCRIBE_PROVIDER=local: the transcription service (needs the same temp folder as this process, docs/DEPLOY.md). */
  TRANSCRIPTION_API_URL: string;
  /** Shared with the transcription service for its progress calls (/api/transcription/progress). */
  TRANSCRIPTION_WEBHOOK_SECRET: string;
  /** TRANSLATE_PROVIDER=local-dev only (refused in production). */
  TRANSLATION_SERVICE_URL: string;
  /** Health address of TRANSLATION_SERVICE_URL. */
  TRANSLATION_HEALTH_URL: string;
  /** TTS_PROVIDER=local-dev only (refused in production). */
  TTS_SERVICE_URL: string;
  /** Shared secret for the local Python services (transcription, translation, voices), sent as X-Cue-Service-Secret; they refuse calls without it in production. */
  AI_SERVICE_SECRET: string;
  /** AI providers (services/aiProviders/, docs/AI_PROVIDERS.md). Which one runs each feature; a missing key keeps that feature in its "not set up" state. In production `local-dev` translation and TTS are refused (licences). */
  TRANSCRIBE_PROVIDER: string;
  /** local-dev (dev only) | deepl | google-cloud (docs/AI_PROVIDERS.md). */
  TRANSLATE_PROVIDER: string;
  /** local-dev (dev only) | elevenlabs | azure | google. */
  TTS_PROVIDER: string;
  /** TRANSCRIBE_PROVIDER=deepgram. */
  DEEPGRAM_API_KEY: string;
  /** Deepgram model. */
  DEEPGRAM_MODEL: string;
  /** TRANSCRIBE_PROVIDER=assemblyai. */
  ASSEMBLYAI_API_KEY: string;
  /** AssemblyAI model; empty = its default. */
  ASSEMBLYAI_SPEECH_MODEL: string;
  /** TRANSCRIBE_PROVIDER=openai. */
  OPENAI_API_KEY: string;
  /** OpenAI transcription model. */
  OPENAI_TRANSCRIBE_MODEL: string;
  /** Time limit of one transcription request, ms; 0 = each provider's own (10 min, AssemblyAI's polling an hour). */
  TRANSCRIBE_TIMEOUT_MS: number;
  /** TRANSLATE_PROVIDER=deepl. */
  DEEPL_API_KEY: string;
  /** TRANSLATE_PROVIDER=google-cloud or TTS_PROVIDER=google. */
  GOOGLE_CLOUD_API_KEY: string;
  /** TTS_PROVIDER=elevenlabs. */
  ELEVENLABS_API_KEY: string;
  /** ElevenLabs model. */
  ELEVENLABS_MODEL: string;
  /** TTS_PROVIDER=azure, with AZURE_SPEECH_REGION. */
  AZURE_SPEECH_KEY: string;
  /** Azure Speech region. */
  AZURE_SPEECH_REGION: string;
  /** Hosted voice id used for the "female" voice; empty = provider default. */
  TTS_VOICE_FEMALE: string;
  /** Hosted voice id used for the "male" voice; empty = provider default. */
  TTS_VOICE_MALE: string;
  /** Audio enhance (services/audioEnhance/): `local` (ffmpeg here, default) or `auphonic` with AUPHONIC_API_KEY. */
  ENHANCE_PROVIDER: string;
  /** ENHANCE_PROVIDER=auphonic. */
  AUPHONIC_API_KEY: string;
  /** AI avatar video (services/aiAvatar/): `none` (default, off) or `tavus` with TAVUS_API_KEY. */
  AVATAR_PROVIDER: string;
  /** AVATAR_PROVIDER=tavus. */
  TAVUS_API_KEY: string;
  /** Anthropic API key for AI writing (titles, descriptions, tags). Empty keeps those features off (503). */
  ANTHROPIC_API_KEY: string;
  /** Where an "Ask Cue" agent run calls Cue's own REST API as the person (services/agent/internalApi.ts); empty = http://127.0.0.1:<PORT>. Must reach this same process's API on a loopback address (agent sign-ins are refused from anywhere else). */
  AGENT_INTERNAL_API_URL: string;
  /** Offline only: lets the Ask Cue evals (services/agent/__eval__/run.ts --mode=real|record) call the real model with ANTHROPIC_API_KEY. Never set in the app, CI or checks. */
  AGENT_EVAL_REAL: boolean;
  /** Test stacks only (ignored in production): Ask Cue runs use a scripted model (services/agent/e2eModel.ts) instead of Anthropic, so the panel can be tested end to end with no key and no spend. */
  AGENT_FAKE_MODEL: boolean;
  /** Stripe billing (config/billing.ts). Without the secret key, the webhook secret and at least one price, payments are "not set up": everyone stays on their current plan and the Billing page says so. */
  STRIPE_SECRET_KEY: string;
  /** Signing secret of the billing webhook <API>/api/billing/webhook. */
  STRIPE_WEBHOOK_SECRET: string;
  /** Price ids (price_...) per paid plan and interval, these six; an empty one is simply not offered. */
  STRIPE_PRICE_CREATOR_MONTHLY: string;
  STRIPE_PRICE_CREATOR_YEARLY: string;
  STRIPE_PRICE_PRO_MONTHLY: string;
  STRIPE_PRICE_PRO_YEARLY: string;
  STRIPE_PRICE_BUSINESS_MONTHLY: string;
  STRIPE_PRICE_BUSINESS_YEARLY: string;
  /** Customer Portal configuration id (bpc_...); empty uses the account's default portal. */
  STRIPE_PORTAL_CONFIG: string;
  /** Free trial on a first subscription, in days; 0 = no trial. */
  STRIPE_TRIAL_DAYS: number;
  /** Days a past-due subscription keeps its plan before the account drops to Free. */
  BILLING_GRACE_DAYS: number;
  /** After a trial or plan ends unpaid and the account has been read-only TRIAL.keepDays (90), move its recordings to the Trash (warned 7 days before). Off until the owner turns it on. */
  READONLY_CLEANUP: boolean;
  /** TEST ONLY: billing runs against the in-process fake Stripe (services/billing/stub/) with stub keys and prices. Never honoured in production. */
  BILLING_STUB: boolean;
  /** Cue's share of each tip, 0-50 (services/money/). OWNER DECISION (OWNER_ACTIONS 3.25): a placeholder until the owner sets it. */
  TIP_FEE_PERCENT: number;
  /** Cue's share of each membership payment, 0-50. OWNER DECISION (same item). */
  MEMBER_FEE_PERCENT: number;
  /** TEST ONLY: tickets, tips, memberships and payout onboarding run against the in-process fake Stripe Connect (services/payments/stub/fakeConnect.ts) with stub keys. Never honoured in production. */
  PAYMENTS_STUB: boolean;
  /** Cue's share of each digital product or pay-per-view sale, 0-50. OWNER DECISION (OWNER_ACTIONS 3.26). */
  PRODUCT_FEE_PERCENT: number;
  /** The largest file a creator can sell, 1-4096 MB (a full episode fits the default). OWNER DECISION (same item). */
  PRODUCT_FILE_MAX_MB: number;
  /** How many times one buyer can download a product file, 1-50. */
  PRODUCT_DOWNLOAD_CAP: number;
  /** Creators selling webinar tickets (config/payments.ts): signing secret of the Connect webhook endpoint (events from connected accounts). With STRIPE_SECRET_KEY, selling is "set up"; without either it is off. */
  STRIPE_CONNECT_WEBHOOK_SECRET: string;
  /** Cue's fee on each ticket, in percent (owner decision; PRODUCT_VISION says 5). */
  TICKET_FEE_PERCENT: number;
  /** Stripe-Version sent on the v2 Accounts calls (v1 calls use the account's pinned version). */
  STRIPE_API_VERSION: string;
}

export const aiEnv: AiEnv = {
  TRANSCRIPTION_API_URL: optional('TRANSCRIPTION_API_URL', 'http://localhost:5002'),
  TRANSCRIPTION_WEBHOOK_SECRET: IS_PROD ? required('TRANSCRIPTION_WEBHOOK_SECRET') : optional('TRANSCRIPTION_WEBHOOK_SECRET', ''),
  TRANSLATION_SERVICE_URL: optional('TRANSLATION_SERVICE_URL', 'http://localhost:5003'),
  TRANSLATION_HEALTH_URL: optional('TRANSLATION_HEALTH_URL', 'http://localhost:5003/health'),
  TTS_SERVICE_URL: optional('TTS_SERVICE_URL', 'http://localhost:5001'),
  AI_SERVICE_SECRET: optional('AI_SERVICE_SECRET', ''),
  TRANSCRIBE_PROVIDER: optional('TRANSCRIBE_PROVIDER', 'local'),
  TRANSLATE_PROVIDER: optional('TRANSLATE_PROVIDER', 'local-dev'),
  TTS_PROVIDER: optional('TTS_PROVIDER', 'local-dev'),
  DEEPGRAM_API_KEY: optional('DEEPGRAM_API_KEY', ''),
  DEEPGRAM_MODEL: optional('DEEPGRAM_MODEL', 'nova-3'),
  ASSEMBLYAI_API_KEY: optional('ASSEMBLYAI_API_KEY', ''),
  ASSEMBLYAI_SPEECH_MODEL: optional('ASSEMBLYAI_SPEECH_MODEL', ''),
  OPENAI_API_KEY: optional('OPENAI_API_KEY', ''),
  OPENAI_TRANSCRIBE_MODEL: optional('OPENAI_TRANSCRIBE_MODEL', 'whisper-1'),
  TRANSCRIBE_TIMEOUT_MS: num('TRANSCRIBE_TIMEOUT_MS', 0),
  DEEPL_API_KEY: optional('DEEPL_API_KEY', ''),
  GOOGLE_CLOUD_API_KEY: optional('GOOGLE_CLOUD_API_KEY', ''),
  ELEVENLABS_API_KEY: optional('ELEVENLABS_API_KEY', ''),
  ELEVENLABS_MODEL: optional('ELEVENLABS_MODEL', 'eleven_multilingual_v2'),
  AZURE_SPEECH_KEY: optional('AZURE_SPEECH_KEY', ''),
  AZURE_SPEECH_REGION: optional('AZURE_SPEECH_REGION', ''),
  TTS_VOICE_FEMALE: optional('TTS_VOICE_FEMALE', ''),
  TTS_VOICE_MALE: optional('TTS_VOICE_MALE', ''),
  ENHANCE_PROVIDER: optional('ENHANCE_PROVIDER', 'local'),
  AUPHONIC_API_KEY: optional('AUPHONIC_API_KEY', ''),
  AVATAR_PROVIDER: optional('AVATAR_PROVIDER', 'none'),
  TAVUS_API_KEY: optional('TAVUS_API_KEY', ''),
  ANTHROPIC_API_KEY: optional('ANTHROPIC_API_KEY', ''),
  AGENT_INTERNAL_API_URL: optional('AGENT_INTERNAL_API_URL', ''),
  AGENT_EVAL_REAL: bool('AGENT_EVAL_REAL', false),
  AGENT_FAKE_MODEL: !IS_PROD && bool('AGENT_FAKE_MODEL', false),
  STRIPE_SECRET_KEY: optional('STRIPE_SECRET_KEY', ''),
  STRIPE_WEBHOOK_SECRET: optional('STRIPE_WEBHOOK_SECRET', ''),
  STRIPE_PRICE_CREATOR_MONTHLY: optional('STRIPE_PRICE_CREATOR_MONTHLY', ''),
  STRIPE_PRICE_CREATOR_YEARLY: optional('STRIPE_PRICE_CREATOR_YEARLY', ''),
  STRIPE_PRICE_PRO_MONTHLY: optional('STRIPE_PRICE_PRO_MONTHLY', ''),
  STRIPE_PRICE_PRO_YEARLY: optional('STRIPE_PRICE_PRO_YEARLY', ''),
  STRIPE_PRICE_BUSINESS_MONTHLY: optional('STRIPE_PRICE_BUSINESS_MONTHLY', ''),
  STRIPE_PRICE_BUSINESS_YEARLY: optional('STRIPE_PRICE_BUSINESS_YEARLY', ''),
  STRIPE_PORTAL_CONFIG: optional('STRIPE_PORTAL_CONFIG', ''),
  STRIPE_TRIAL_DAYS: Math.max(0, Math.floor(num('STRIPE_TRIAL_DAYS', 0))),
  BILLING_GRACE_DAYS: Math.max(0, num('BILLING_GRACE_DAYS', 7)),
  BILLING_STUB: !IS_PROD && bool('BILLING_STUB', false),
  READONLY_CLEANUP: bool('READONLY_CLEANUP', false),
  TIP_FEE_PERCENT: Math.min(50, Math.max(0, num('TIP_FEE_PERCENT', 5))),
  MEMBER_FEE_PERCENT: Math.min(50, Math.max(0, num('MEMBER_FEE_PERCENT', 5))),
  PAYMENTS_STUB: !IS_PROD && bool('PAYMENTS_STUB', false),
  PRODUCT_FEE_PERCENT: Math.min(50, Math.max(0, num('PRODUCT_FEE_PERCENT', 5))),
  PRODUCT_FILE_MAX_MB: Math.round(Math.min(4096, Math.max(1, num('PRODUCT_FILE_MAX_MB', 500)))),
  PRODUCT_DOWNLOAD_CAP: Math.round(Math.min(50, Math.max(1, num('PRODUCT_DOWNLOAD_CAP', 5)))),
  STRIPE_CONNECT_WEBHOOK_SECRET: optional('STRIPE_CONNECT_WEBHOOK_SECRET', ''),
  TICKET_FEE_PERCENT: Math.min(50, Math.max(0, num('TICKET_FEE_PERCENT', 5))),
  STRIPE_API_VERSION: optional('STRIPE_API_VERSION', '2026-11-18.endive'),
};
