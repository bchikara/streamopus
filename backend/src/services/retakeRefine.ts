import type { LlmClient } from './llm';
import type { JsonSchema } from './llm/types';
import type { CleanupWord } from '../utils/cleanupDetect';
import type { RetakeGroup } from '../utils/retakeFind';

/**
 * The optional AI check of Find retakes (POST /api/edits/:id/retakes/refine).
 * The words and sound already decide everything (services/editRetakes.ts);
 * when ANTHROPIC_API_KEY is set, a language model reads each found group's
 * attempts and says whether it really is a retake and which attempt reads
 * best. Without a key the client is not available and the route answers 503
 * 'ai-unavailable'; the editor shows that calmly and keeps working.
 */

export interface RetakeVerdict { id: string; retake: boolean; keep: number }

/** Groups sent in one call, and characters of each attempt. */
const MAX_GROUPS = 40;
const MAX_ATTEMPT_CHARS = 600;

const schema: JsonSchema = {
  type: 'object', additionalProperties: false, required: ['verdicts'],
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'retake', 'keep'],
        properties: {
          id: { type: 'string', description: 'The group id as given' },
          retake: { type: 'boolean', description: 'True when the speaker is redoing the same passage, false when the repetition is meant' },
          keep: { type: 'integer', description: 'Index of the attempt to keep, counting from 0' },
        },
      },
    },
  },
};

const SYSTEM = 'You review a spoken recording\'s transcript for retakes: places where a speaker stopped and said the same passage again. '
  + 'For each group you get the attempts in the order they were said. Decide whether it is a retake (not a deliberate repetition, a refrain or emphasis) '
  + 'and which attempt to keep: the last complete, fluent one unless an earlier one is clearly better. Answer for every group.';

const attemptText = (words: ReadonlyArray<CleanupWord>, from: number, to: number) => words.slice(from, to + 1).map((w) => w.text.trim()).join(' ').slice(0, MAX_ATTEMPT_CHARS);

export function refinePrompt(groups: ReadonlyArray<RetakeGroup>, words: ReadonlyArray<CleanupWord>): string {
  return groups.slice(0, MAX_GROUPS).map((g) => {
    const lines = g.attempts.map((a, k) => `  [${k}] ${attemptText(words, a.from, a.to)}`).join('\n');
    return `<group id="${g.id}"${g.cue ? ` cue="${g.cue}"` : ''}>\n${lines}\n</group>`;
  }).join('\n');
}

/** Verdicts for the groups; ids and indexes are checked against what was sent. */
export async function refineRetakes(llm: LlmClient, userId: string, groups: ReadonlyArray<RetakeGroup>, words: ReadonlyArray<CleanupWord>): Promise<RetakeVerdict[]> {
  if (groups.length === 0) return [];
  const sent = new Map(groups.slice(0, MAX_GROUPS).map((g) => [g.id, g.attempts.length]));
  const result = await llm.generateJson<{ verdicts: RetakeVerdict[] }>({
    userId, feature: 'retakes', tier: 'cheap', system: SYSTEM, user: refinePrompt(groups, words), schema, maxTokens: 2000,
    check: (v) => (v.verdicts.every((x) => sent.has(x.id) && x.keep >= 0 && x.keep < (sent.get(x.id) ?? 0)) ? null : 'Unknown group id or attempt index'),
  });
  return result.value.verdicts;
}
