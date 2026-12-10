'use client';

import { Mic, Square } from 'lucide-react';
import { timecode } from '@/lib/edit/timeline';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { SOUND_PANEL } from '../sound/ops';
import { openMicrophone, stop, useVoiceover, useVoiceoverEditor } from './session';

/**
 * The timeline toolbar's Voiceover button, always in view (iMovie and
 * Camtasia put the record control on the timeline): it opens the Sound
 * panel's recorder with the mic ready; while recording it is the red Stop
 * with the running time, so a take can be stopped from wherever you are.
 * It also keeps the recording session tied to this editor (useVoiceoverEditor).
 */

const TOOL = `inline-flex h-8 items-center gap-1.5 rounded-full border-[1.5px] border-black px-3 text-[13px] font-medium ${FOCUS}`;

export function VoiceoverButton({ editor }: { editor: Editor }) {
  useVoiceoverEditor(editor);
  const v = useVoiceover();
  if (v.phase === 'countdown' || v.phase === 'recording') {
    return (
      <button type="button" data-testid="edit-voiceover-stop" onClick={() => stop()} title="Stop recording (Space or Esc)"
        className={`${TOOL} bg-[#FF3B1F] text-black hover:bg-[#E5321A]`}>
        {v.phase === 'countdown' ? <span className="tabular-nums">Starting in {v.count}</span> : (
          <>
            <Square size={11} fill="currentColor" aria-hidden />
            <span className="tabular-nums">{v.waiting ? 'Waiting' : timecode(v.seconds)}</span>
            <span>Stop</span>
          </>
        )}
      </button>
    );
  }
  return (
    <button type="button" data-testid="edit-voiceover-open" onClick={() => { editor.show(SOUND_PANEL); if (v.phase === 'idle') void openMicrophone(); }}
      title="Record a voiceover at the playhead" className={`${TOOL} bg-white hover:bg-[#F6F7F8]`}>
      <Mic size={14} aria-hidden /> Voiceover
    </button>
  );
}

/** Over the preview: the 3-2-1 before a take, then a small recording light (the canvas stays visible to talk to). */
export function VoiceoverOverlay() {
  const v = useVoiceover();
  if (v.phase === 'countdown') {
    return (
      <div role="status" aria-live="assertive" data-testid="edit-voiceover-countdown" className="pointer-events-none absolute inset-0 z-[30] grid place-items-center bg-black/35">
        <span className="grid h-24 w-24 place-items-center rounded-full border-2 border-black bg-white font-tape-display text-[48px] font-bold text-black shadow-[0_4px_0_0_#000]">{v.count}</span>
      </div>
    );
  }
  if (v.phase !== 'recording') return null;
  return (
    <div role="status" data-testid="edit-voiceover-live" className="pointer-events-none absolute left-2 top-2 z-[30] flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-[12px] font-semibold text-black shadow-[0_2px_0_0_#000] ring-[1.5px] ring-black">
      <span className="h-2 w-2 animate-pulse rounded-full bg-[#FF3B1F]" aria-hidden />
      {v.waiting ? 'Waiting for the video' : <span className="tabular-nums">Recording {timecode(v.seconds)}</span>}
    </div>
  );
}
