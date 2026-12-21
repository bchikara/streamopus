import { call } from '@/lib/meeting/api';
import type { AskAnswer } from './askView';

export { viewOfAnswer, type AskAnswer, type AskView } from './askView';

/**
 * Ask to join from the studio address (backend controllers/askToJoinController.ts).
 * `ref` is the address as typed (slug or id). The answers carry only the
 * asker's own status, never anything about the session.
 */

const base = (ref: string) => `/api/sessions/${encodeURIComponent(ref)}/ask-to-join`;

export const askToJoin = (ref: string) => call<AskAnswer>(base(ref), { method: 'POST' });
export const askStatus = (ref: string) => call<AskAnswer>(base(ref));
export const cancelAsk = (ref: string) => call<{ withdrawn?: boolean }>(base(ref), { method: 'DELETE' });
