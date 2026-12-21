import type { ITranscriptWord } from '../../models/Transcript';
import type { OwnedRecording } from '../editSource';
import { cleanupFor } from '../editCleanup';
import { DEFAULT_KEEP, DEFAULT_MIN_SILENCE } from '../../utils/cleanupDetect';
import { loadTake } from '../clipDirect/run';
import { directedCandidates } from '../clipDirect/directed';
import { parsePrompt, sentencesOf } from '../../utils/clipPrompt';
import { generateChapters } from '../chapterGenerator';
import { keyPhraseTitler } from '../chapterTitler';
import type { AssistCommand } from '../../utils/editAssist/command';
import { secondsOf, type RawProposal, type Range } from '../../utils/editAssist/proposals';

/**
 * The rule-based answers of "Ask the editor": each command is turned into
 * proposals by the finders the editor already uses (Clean up's fillers and
 * silences, directed clipping, the chapter draft), so with no AI set up the
 * commonest asks still work. Nothing is saved here: proposals only.
 */

export interface AssistTake { userId: string; recording: OwnedRecording; words: ITranscriptWord[]; duration: number }
export interface RulesAnswer { proposals: RawProposal[]; note?: string }

const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const spoken = (sec: number) => (sec >= 90 ? `${Math.round(sec / 6) / 10} min` : `${Math.round(sec * 10) / 10} s`);

/** Filler words and long silences, as Clean up finds them, each kind one proposal. */
async function tighten(take: AssistTake, fillers: boolean, silences: boolean): Promise<RulesAnswer> {
  const found = await cleanupFor(take.recording, {
    fillers, silences, hedges: false, minSilence: DEFAULT_MIN_SILENCE, keep: DEFAULT_KEEP, retakes: false, boring: false, minBoring: 4, sources: [],
  }, { userId: take.userId });
  if (found.status === 'preparing') return { proposals: [], note: 'Cue is still reading the sound of this take. Ask again in a moment.' };
  const out: RawProposal[] = [];
  if (fillers && found.fillers.length) {
    const ranges: Range[] = found.fillers.map((f) => ({ start: take.words[f.wordIndex]?.start ?? f.start, end: take.words[f.wordIndex + Math.max(1, f.wordCount) - 1]?.end ?? f.end }));
    const words = [...new Set(found.fillers.map((f) => `"${f.text.toLowerCase()}"`))].slice(0, 4).join(', ');
    out.push({ kind: 'cut', title: `Remove ${plural(ranges.length, 'filler word', 'filler words')}`, why: `Words like ${words} that add nothing. Each is cut on its own word edges, so no other word is touched.`, ranges });
  }
  if (silences && found.silences.length) {
    const ranges: Range[] = found.silences.map((s) => ({ start: s.cutStart, end: s.cutEnd }));
    out.push({ kind: 'cut', title: `Shorten ${plural(ranges.length, 'long silence', 'long silences')}`, why: `Pauses of ${DEFAULT_MIN_SILENCE} s or more, cut down to a natural ${DEFAULT_KEEP} s. Removes ${spoken(secondsOf(ranges))}.`, ranges });
  }
  const note = out.length ? undefined : found.fillersSupported === false && fillers && !silences ? 'Filler words are found in English only for now.' : 'Nothing to tighten: no filler words or long silences found.';
  return { proposals: out, note };
}

/** The first (or last) N seconds, ended at a sentence edge so no sentence is cut in half. */
function cutEdge(take: AssistTake, seconds: number, atStart: boolean): RulesAnswer {
  if (seconds >= take.duration - 1) return { proposals: [], note: `This take is only ${spoken(take.duration)} long.` };
  const sentences = sentencesOf(take.words);
  let range: Range;
  if (atStart) {
    const next = sentences.find((s) => s.startSec >= seconds - 0.5);
    range = { start: 0, end: next ? Math.max(0.05, next.startSec - 0.05) : seconds };
  } else {
    const from = take.duration - seconds;
    const prev = [...sentences].reverse().find((s) => s.endSec <= from + 0.5);
    range = { start: prev ? prev.endSec + 0.05 : from, end: take.duration };
  }
  const where = atStart ? `the first ${spoken(seconds)}` : `the last ${spoken(seconds)}`;
  return {
    proposals: [{
      kind: 'cut', title: `Cut ${where} (${mmss(range.start)}-${mmss(range.end)})`,
      why: `You asked to cut ${where}. It ${atStart ? 'ends where the next sentence starts' : 'starts where a sentence ends'}, so no sentence is cut in half.`, ranges: [range],
    }],
  };
}

/** Directed clipping's word matcher: up to three clips of about the length asked for. */
async function clipAbout(take: AssistTake, seconds: number, topic: string): Promise<RulesAnswer> {
  const full = await loadTake(take.userId, String(take.recording._id));
  const plan = parsePrompt(topic);
  const minSec = Math.max(5, Math.round(seconds * 0.8));
  const maxSec = Math.min(180, Math.max(minSec + 1, Math.round(seconds * 1.2)));
  const found = directedCandidates(full.words, full.duration, plan, { minSec, maxSec }, 3, full.marks, full.av).filter((c) => (c.relevance ?? 0) > 0);
  if (!found.length) return { proposals: [], note: `No moment about "${topic}" found in the words of this take. Try other words.` };
  return {
    proposals: found.map((c, i) => ({
      kind: 'clip' as const, start: c.startSec, end: c.endSec,
      title: `${i === 0 ? 'Best' : 'Another'} ${Math.round(c.endSec - c.startSec)} s clip about ${topic} (${mmss(c.startSec)})`,
      why: c.terms.length ? `Says ${c.terms.slice(0, 4).map((t) => `"${t}"`).join(', ')}; cut to whole sentences.` : 'Matches your words; cut to whole sentences.',
    })),
  };
}

/** Cue's chapter draft from the words (the same one the Library makes), as a list to approve. */
async function chapters(take: AssistTake): Promise<RulesAnswer> {
  const made = await generateChapters(take.words, take.duration, [], keyPhraseTitler);
  if (made.chapters.length < 2) return { proposals: [], note: 'No clear change of topic found, so there are no chapters to suggest.' };
  return {
    proposals: [{
      kind: 'chapters', title: `Set ${made.chapters.length} chapters`,
      why: 'Where the topic changes in the transcript, titled from its key phrases. Replaces the take\'s chapter list.',
      chapters: made.chapters.map((c) => ({ start: c.startSec, title: c.title })),
    }],
  };
}

export async function rulesAnswer(take: AssistTake, command: AssistCommand): Promise<RulesAnswer> {
  switch (command.kind) {
    case 'tighten': return tighten(take, true, true);
    case 'fillers': return tighten(take, true, false);
    case 'silences': return tighten(take, false, true);
    case 'cut-start': return cutEdge(take, command.seconds, true);
    case 'cut-end': return cutEdge(take, command.seconds, false);
    case 'clip': return clipAbout(take, command.seconds, command.topic);
    case 'chapters': return chapters(take);
    default: return { proposals: [] };
  }
}
