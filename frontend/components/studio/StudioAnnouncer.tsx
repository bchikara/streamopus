'use client';

import { useEffect, useRef, useState } from 'react';
import { useParticipantsSelector } from '@/contexts/studioStores';
import { useMyUpload } from '@/lib/recording/uploadProgressStore';
import { studioAnnouncements, type StudioMoment } from '@/lib/a11y/studioAnnouncements';

/**
 * One hidden polite live region for the studio's state changes (WCAG 4.1.3):
 * recording started or stopped, on air, someone joined or left, your upload
 * saved or failed (lib/a11y/studioAnnouncements.ts). Meet and Zoom say these
 * moments once; the on-screen clocks stay silent timers. Mounted once, in the
 * top bar every role sees.
 */

type Person = readonly [string, string];
const samePeople = (a: readonly Person[], b: readonly Person[]) => a.length === b.length && a.every((x, i) => x[0] === b[i][0] && x[1] === b[i][1]);

function uploadState(phase: string): StudioMoment['upload'] {
  if (phase === 'uploading' || phase === 'finishing') return 'uploading';
  if (phase === 'saved') return 'saved';
  if (phase === 'failed') return 'failed';
  return 'none';
}

export function StudioAnnouncer({ recording, paused, live, platforms }: { recording: boolean; paused: boolean; live: boolean; platforms: readonly string[] }) {
  const people = useParticipantsSelector<readonly Person[]>(
    (all) => [...all.values()].map((p) => [p.userId || p.socketId, p.userName || 'A guest'] as const),
    samePeople,
  );
  const upload = uploadState(useMyUpload().phase);
  const [text, setText] = useState('');
  const prev = useRef<StudioMoment | null>(null);
  const pending = useRef<string[]>([]);
  const timer = useRef(0);
  const platformKey = platforms.join(',');

  useEffect(() => {
    const next: StudioMoment = { recording, paused, live, platforms: platformKey ? platformKey.split(',') : [], people: new Map(people), upload };
    const before = prev.current;
    prev.current = next;
    // The first render is the room as you arrive: nothing has changed yet.
    if (!before) return;
    const lines = studioAnnouncements(before, next);
    if (lines.length === 0) return;
    // Changes close together are said together; clear first so the same words twice (two takes) are read twice.
    pending.current.push(...lines);
    setText('');
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setText(pending.current.join('. ')); pending.current = []; timer.current = 0; }, 150);
  }, [recording, paused, live, platformKey, people, upload]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="studio-announcer">{text}</div>;
}
