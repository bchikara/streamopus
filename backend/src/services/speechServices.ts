import { usable } from './aiProviders';

/**
 * Whether each speech feature can run here now (services/aiProviders/): its
 * provider is configured (key present, licence allowed in production) and,
 * for a local service, answering. Screens show a calm "not set up" line
 * instead of a failure after the person waited. Local answers are kept 30 s.
 */

export const ttsAvailable = (): Promise<boolean> => usable('tts');
export const translationAvailable = (): Promise<boolean> => usable('translate');
export const transcriptionAvailable = (): Promise<boolean> => usable('transcribe');

/** The code a route answers (with 503) when a speech feature is not set up; screens show their calm "not set up" line for it. */
export const SPEECH_UNAVAILABLE = 'ai-unavailable';
