import type { LlmClient } from './llm';
import type { JsonSchema } from './llm/types';
import type { NoteLine, NotePerson } from '../utils/meetingNotes';
import { hashKey, MEMORY_MAX_TEXT, type MemoryItem } from '../utils/meetingMemory';
import { notesPrompt } from './meetingNotesAi';

/**
 * The language-model layer of meeting memory (tracker mtg-memory): reads the
 * transcript for things worth knowing next time you meet these people (what
 * someone works on, when they are away, how they like to work, where a
 * project stands), beyond the decisions and action items the notes keep.
 * Without ANTHROPIC_API_KEY it is not called and memory keeps the facts read
 * by rules (utils/meetingMemory.ts factsOf). Takes the client as an argument
 * so services/__checks__/meeting-memory-ai.check.ts passes a fake one.
 */

const MAX_FACTS = 12;

const schema: JsonSchema = {
  type: 'object', additionalProperties: false, required: ['facts'],
  properties: {
    facts: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['text', 'about', 'line'],
        properties: {
          text: { type: 'string', description: 'One short sentence that names the person, e.g. "Sam is out the week of Dec 8"' },
          about: { type: 'array', items: { type: 'string', description: 'Exactly one of the participant names given' } },
          line: { type: 'integer', description: 'The line number it came from' },
        },
      },
    },
  },
};

const SYSTEM = 'You keep a private memory for one person across their meetings. From the transcript, list the few facts worth knowing the next time '
  + 'they meet these people: what someone is working on, when they are away, how they prefer to work, their role, where a project stands. '
  + 'Leave out decisions and action items (kept elsewhere), small talk, anything sensitive (health, family, money, politics, religion) and '
  + 'anything not said in the transcript. Name only participants listed. Return an empty list when nothing is worth keeping.';

export async function memoryFactsAi(llm: LlmClient, userId: string, m: { lines: ReadonlyArray<NoteLine>; people: ReadonlyArray<NotePerson> }): Promise<MemoryItem[]> {
  if (!m.lines.length) return [];
  const byName = new Map(m.people.map((p) => [p.name.trim().toLowerCase(), p]));
  const { value } = await llm.generateJson<{ facts: Array<{ text: string; about: string[]; line: number }> }>({
    userId, feature: 'meeting-memory', tier: 'cheap', system: SYSTEM, user: notesPrompt(m.lines, m.people), schema, maxTokens: 1200, effort: 'low',
    check: (v) => (v.facts.every((f) => f.line >= 0 && f.line < m.lines.length && f.about.length > 0 && f.about.every((n) => byName.has(n.trim().toLowerCase())))
      ? null : 'Use only the line numbers and participant names given.'),
  });
  const seen = new Set<string>();
  const out: MemoryItem[] = [];
  for (const f of value.facts.slice(0, MAX_FACTS)) {
    const text = f.text.trim().slice(0, MEMORY_MAX_TEXT);
    const key = `x:${hashKey(text)}`;
    if (!text || seen.has(key)) continue;
    seen.add(key);
    const line = m.lines[f.line];
    const about = [...new Set(f.about.map((n) => n.trim().toLowerCase()))].map((n) => byName.get(n) as NotePerson).map((p) => ({ userId: p.userId, name: p.name }));
    out.push({ key, kind: 'person', text, about, lineId: line.id, startMs: line.startMs, source: 'ai' });
  }
  return out;
}
