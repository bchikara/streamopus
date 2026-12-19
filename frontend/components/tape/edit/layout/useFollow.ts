'use client';

import { useCallback, useState } from 'react';
import { api } from '@/lib/api';
import { loadPeaks } from '@/lib/edit/api';
import { followSpeaker, matchSpeakers, talksFromPeaks, talksFromWords, type FollowOptions, type PersonPeaks, type SpokenWord, type Talk } from '@/lib/edit/follow';
import { SOURCE_STRIDE } from '@/lib/edit/doc';
import { tidyLayouts } from '@/lib/edit/layouts';
import { logger } from '@/lib/logger';
import type { Editor } from '../editor';

/**
 * Runs Follow the speaker on the take (lib/edit/follow.ts): the transcript's
 * speaker per word when every speaker in it is a person in the take, else
 * each person's own waveform. The result replaces the edit's layout sections
 * in one undo step.
 */

export type FollowState = { step: 'idle' } | { step: 'working' } | { step: 'done'; sections: number; from: 'transcript' | 'sound' } | { step: 'failed'; message: string };

const PEAKS_PER_SEC = 20;
const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
type Person = Editor['source']['people'][number];
const voiceTrack = (p: Person) => p.audio?.trackId ?? (p.video?.hasAudio ? p.video.trackId : undefined);

async function wordsOf(recordingId: string): Promise<SpokenWord[]> {
  const r = (await api.get(`/api/recordings/${recordingId}/transcript`)) as { transcript?: { words?: SpokenWord[] } | null };
  return r.transcript?.words ?? [];
}

/** One person's waveform; a drawing still being made is asked for again a few times. */
async function peaksOf(p: Person): Promise<PersonPeaks | null> {
  const track = voiceTrack(p);
  if (!track) return null;
  for (let tries = 0; tries < 6; tries++) {
    const r = await loadPeaks(track, PEAKS_PER_SEC);
    if (r.state === 'ready') return { person: p.id, per: r.per, peaks: r.peaks };
    if (r.state === 'failed' || r.retryMs > 5000) return null;
    await wait(1500);
  }
  return null;
}

/** Who talks when in the take: from the transcript when it names everyone, else from each voice. Also used by edit templates. */
export async function listen(editor: Editor): Promise<{ talks: Talk[]; from: 'transcript' | 'sound' }> {
  const { source } = editor;
  const words = source.hasTranscript ? await wordsOf(source.recordingId).catch(() => []) : [];
  const speakers = Array.from(new Set(words.map((w) => w.speaker).filter((s): s is string => Boolean(s))));
  const who = matchSpeakers(speakers, source.people);
  // The transcript is used when it names at least two people and every name in it is someone in the take.
  if (speakers.length > 1 && who.size === speakers.length) return { talks: talksFromWords(words, who), from: 'transcript' };
  const tracks = (await Promise.all(source.people.map(peaksOf))).filter((t): t is PersonPeaks => t !== null);
  return { talks: talksFromPeaks(tracks), from: 'sound' };
}

export function useFollow(editor: Editor) {
  const [state, setState] = useState<FollowState>({ step: 'idle' });
  const run = useCallback(async (options: Partial<FollowOptions>) => {
    setState({ step: 'working' });
    try {
      const heard = await listen(editor);
      const made = followSpeaker(heard.talks, editor.source.duration, options);
      if (!made) { setState({ step: 'failed', message: 'Could not hear who is talking in this take.' }); return; }
      const { store } = editor;
      // Follow works on the edit's own take; the layout changes of added sources (on their own slots) are kept.
      const layouts = tidyLayouts([...made.layouts, ...store.current().layouts.filter((l) => l.at >= SOURCE_STRIDE)]);
      store.commit({ ...store.current(), layouts }, 'Followed the speaker');
      editor.select(null);
      setState({ step: 'done', sections: layouts.length, from: heard.from });
    } catch (e) {
      logger.warn('editor: follow the speaker failed', e);
      setState({ step: 'failed', message: 'That did not work. Try again.' });
    }
  }, [editor]);
  return { state, run };
}
