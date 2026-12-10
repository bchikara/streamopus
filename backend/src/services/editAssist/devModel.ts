import { env } from '../../config/env';
import { getLlm, mongoMeter, planCap, type LlmClient } from '../llm';
import { createLlmClient } from '../llm/client';

/**
 * A stand-in model for browser tests of "Ask the editor" (POST
 * /api/dev/assist/model, mounted only outside production): the next answers
 * for ONE signed-in person are this fixed JSON, sent through the real client
 * (plan cap, schema check, metering, held until applied). Everyone else, and
 * every production server, gets the real client.
 */

const fakes = new Map<string, unknown>();

export function setFakeModel(userId: string, answer: unknown | null): void {
  if (env.NODE_ENV === 'production') return;
  if (answer === null) fakes.delete(userId); else fakes.set(userId, answer);
}

function fakeClient(answer: unknown): LlmClient {
  return createLlmClient({
    apiKey: 'fake', meter: mongoMeter, cap: planCap, maxRetries: 0,
    transport: async () => ({
      status: 200,
      body: { model: 'fake-model', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }], usage: { input_tokens: 1000, output_tokens: 200 } },
    }),
  });
}

/** The client "Ask the editor" uses for this person. */
export function assistLlm(userId: string): LlmClient {
  if (env.NODE_ENV !== 'production' && fakes.has(userId)) return fakeClient(fakes.get(userId));
  return getLlm();
}
