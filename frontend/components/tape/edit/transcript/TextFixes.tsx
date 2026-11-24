'use client';

import { useCallback, useState } from 'react';
import { corrections, sameWords } from '@/lib/edit/captionFixes';
import type { CorrectWords } from './useFind';
import { CorrectBar } from './CorrectBar';
import { SpeakerEditor } from './SpeakerEditor';
import { useFixHistory, type Fix, type Say, type SpeakerChange, type SpeakerTools } from './fixHistory';

/**
 * Correcting words and naming speakers from a transcript, the same in the
 * editor (TranscriptPanel.tsx) and the Library (SessionTranscript.tsx):
 * which word or speaker is being fixed, saving it, and each saved fix as an
 * undo step of its own (fixHistory.ts). The bars render under the text, the
 * way Descript's correction box sits by the script rather than over the
 * video; nothing here ever cuts media.
 */

interface Args {
  words: ReadonlyArray<{ text: string; speakerId?: string }>;
  onCorrect?: CorrectWords;
  speakers?: SpeakerTools;
  say: Say;
}

const quoted = (s: string) => `“${s.trim()}”`;

/** The fix that takes word corrections back (and does them again). */
function correctionFix(onCorrect: CorrectWords, changes: ReturnType<typeof corrections>): Fix {
  const back = changes.map((c) => ({ i: c.i, from: c.to, to: c.from }));
  return { undo: () => onCorrect(back), redo: () => onCorrect(changes) };
}

export function useTextFixes({ words, onCorrect, speakers, say }: Args) {
  const [correcting, setCorrecting] = useState<number | null>(null);
  const [speakerAt, setSpeakerAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const history = useFixHistory(say);

  const correct = useCallback((i: number) => { if (onCorrect && words[i]) { setSpeakerAt(null); setCorrecting(i); } }, [onCorrect, words]);
  const editSpeaker = useCallback((i: number) => { if (speakers && words[i]) { setCorrecting(null); setSpeakerAt(i); } }, [speakers, words]);

  const saveCorrection = async (typed: string, all: boolean) => {
    if (!onCorrect || correcting === null) return;
    const from = words[correcting].text;
    const changes = corrections(words, correcting, typed, all);
    if (!changes.length) { setCorrecting(null); return; }
    setBusy(true);
    const problem = await onCorrect(changes);
    setBusy(false);
    if (problem) { say(problem); return; }
    setCorrecting(null);
    history.push(changes.length === 1 ? `Corrected ${quoted(from)} to ${quoted(typed)}.` : `Corrected ${changes.length} ${quoted(from)} to ${quoted(typed)}.`, correctionFix(onCorrect, changes));
  };

  const saveSpeaker = async (change: Omit<SpeakerChange, 'id'>, label: string) => {
    if (!speakers || speakerAt === null) return;
    const me = speakers.at(speakerAt).find((s) => s.id === words[speakerAt].speakerId) ?? null;
    if (!me) return;
    setBusy(true);
    const made = await speakers.save(speakerAt, { id: me.id, ...change });
    setBusy(false);
    if (typeof made === 'string') { say(made); return; }
    setSpeakerAt(null);
    history.push(label, made);
  };

  return { correcting, speakerAt, busy, correct, editSpeaker, saveCorrection, saveSpeaker, close: () => { setCorrecting(null); setSpeakerAt(null); }, undo: history.undo, redo: history.redo };
}

export type TextFixState = ReturnType<typeof useTextFixes>;

/** The open correction or speaker bar, or nothing. */
export function FixBars({ fixes, words, speakers }: { fixes: TextFixState; words: ReadonlyArray<{ text: string; speakerId?: string }>; speakers?: SpeakerTools }) {
  if (fixes.correcting !== null && words[fixes.correcting]) {
    const i = fixes.correcting;
    return <CorrectBar key={i} word={words[i].text} same={sameWords(words, i).length} busy={fixes.busy} onSave={(t, all) => void fixes.saveCorrection(t, all)} onCancel={fixes.close} />;
  }
  if (fixes.speakerAt !== null && speakers) {
    const list = speakers.at(fixes.speakerAt);
    const me = list.find((s) => s.id === words[fixes.speakerAt as number]?.speakerId);
    if (!me) return null;
    const others = list.filter((s) => s.id !== me.id);
    return (
      <SpeakerEditor key={me.id} speaker={me} others={others} busy={fixes.busy} onClose={fixes.close}
        onRename={(name) => void fixes.saveSpeaker({ name }, name ? `Named ${quoted(me.name)} ${quoted(name)} everywhere.` : `${quoted(me.name)} is shown as ${quoted(me.id)} again.`)}
        onMerge={(into) => void fixes.saveSpeaker({ sameAs: into }, into ? `${quoted(me.name)} and ${quoted(others.find((o) => o.id === into)?.name ?? into)} are now one speaker.` : `${quoted(me.name)} is a speaker of their own again.`)} />
    );
  }
  return null;
}
