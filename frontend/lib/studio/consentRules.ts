/**
 * The studio's side of recording consent (backend utils/recordingConsent.ts
 * holds the rules; the server enforces them). Pure, so
 * __checks__/consent.check.mjs runs it with nothing started.
 */

interface ConsentStage { stage: string[]; needConsent?: string[] }

/** People on stage who have not agreed yet: a take cannot start while there are any. */
export function takeWaitingFor(state: ConsentStage | null): string[] {
  if (!state) return [];
  return (state.needConsent ?? []).filter((id) => state.stage.includes(id));
}

/** Asked onto the stage, still backstage until they agree. */
export function askedToJoin(state: ConsentStage | null, userId: string): boolean {
  return Boolean(state && userId && (state.needConsent ?? []).includes(userId) && !state.stage.includes(userId));
}

/** Does this person (a guest) see the consent prompt in the studio? */
export function showConsentPrompt(state: ConsentStage | null, userId: string): boolean {
  return Boolean(state && userId && (state.needConsent ?? []).includes(userId));
}

/** "Waiting for Sam to agree to be recorded." for one or several people (same wording as the server). */
export function waitingMessage(names: string[]): string {
  const clean = names.map((n) => n.trim() || 'a guest');
  if (clean.length === 0) return '';
  const who = clean.length === 1 ? clean[0] : `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]}`;
  return `Waiting for ${who} to agree to be recorded.`;
}
