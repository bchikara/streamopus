'use client';

import { Headphones, Loader2, Mic, RotateCcw, Square } from 'lucide-react';
import { useAudioLevel } from '@/hooks/useAudioLevel';
import { timecode } from '@/lib/edit/timeline';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHECKBOX, FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { Choice } from '../export/Choice';
import { useLibrary } from '../sound/library';
import { useEditedTime } from '../usePlayer';
import {
  addRecovered, closeMicrophone, discardRecovered, dismissProblem, openMicrophone, record, retryUpload, setMonitor, setReplaceChoice, stop, useVoiceover,
  type Monitor, type VoiceState,
} from './session';

/**
 * Record a voiceover, at the top of the Sound panel. Researched against
 * iMovie (Voiceover Options: input, volume meter, "Mute project", 3-2-1),
 * Camtasia ("Mute timeline during recording", narration plays the timeline),
 * Clipchamp (3 s countdown, Retake; users ask for the video to play while
 * they talk), Descript's Editor Recorder (mic choice, optional countdown,
 * "Replace selection" records over highlighted script) and CapCut (echo from
 * speakers, a "mute project audio" toggle people cannot find). So: mic picker
 * and a live level meter before you start; what you hear while recording,
 * said next to a headphones hint; Replace selection when a stretch is
 * selected; a big Record; Retake after a take. Problems are one calm line
 * with the way out (Try again, another mic), never a dialog.
 */

const MONITORS: Array<{ id: Monitor; label: string }> = [{ id: 'mute', label: 'Muted' }, { id: 'low', label: 'Quieter' }, { id: 'on', label: 'Full' }];
const SMALL = `inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-2.5 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`;
const LINE = 'rounded-[10px] px-3 py-2 text-[13px] leading-snug';

function Meter({ stream }: { stream: MediaStream | null }) {
  const level = useAudioLevel(stream);
  const loud = level >= 0.95;
  return (
    <div className="flex items-center gap-2">
      <div role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)} data-testid="edit-voiceover-meter" data-level={level} className="h-2 flex-1 overflow-hidden rounded-full bg-[#E3E5E8]">
        <div className={`h-full rounded-full transition-[width] duration-75 ${loud ? 'bg-[#FF3B1F]' : 'bg-[#C7F000]'}`} style={{ width: `${Math.round(level * 100)}%` }} />
      </div>
      <span className="w-[72px] shrink-0 text-right text-[11px] text-[#6B6F76]">{loud ? 'Very loud' : level > 0.05 ? 'Hearing you' : 'Quiet'}</span>
    </div>
  );
}

function ProblemLine({ v }: { v: VoiceState }) {
  const p = v.problem;
  if (!p) return null;
  const failure = p.kind === 'upload' || p.kind === 'record';
  const again = p.kind === 'upload' ? retryUpload : p.kind === 'lost' || p.kind === 'empty' ? null : () => void openMicrophone();
  return (
    <div role={failure ? 'alert' : 'status'} data-testid="edit-voiceover-problem" data-kind={p.kind} className={`${LINE} ${failure ? 'bg-[#FFF1EE] text-[#7A1A0B]' : 'bg-[#F1F2F4] text-[#2B2E33]'}`}>
      <p>{p.text}</p>
      <div className="mt-1.5 flex gap-1.5">
        {again && <button type="button" onClick={again} className={SMALL}>Try again</button>}
        {p.kind !== 'upload' && <button type="button" onClick={dismissProblem} className={SMALL}>OK</button>}
      </div>
    </div>
  );
}

function Recovered({ v }: { v: VoiceState }) {
  if (!v.recovered) return null;
  return (
    <div role="status" data-testid="edit-voiceover-recovered" className={`${LINE} bg-[#F1F2F4]`}>
      <p>{v.recovered.take.name} was recorded when you last left the page and is not in the edit yet.</p>
      <div className="mt-1.5 flex gap-1.5">
        <button type="button" onClick={addRecovered} className={SMALL}>Add it at {timecode(v.recovered.take.plan.at)}</button>
        <button type="button" onClick={discardRecovered} className={SMALL}>Discard</button>
      </div>
    </div>
  );
}

/** Mic, meter, what you hear, replace: shown once the mic is open. */
function Setup({ editor, v }: { editor: Editor; v: VoiceState }) {
  const range = editor.selection?.kind === 'range' ? editor.selection : null;
  return (
    <div className="mt-3 space-y-3">
      <label className="block text-[12px] font-medium text-[#4A4E55]">Microphone
        <select data-testid="edit-voiceover-mic" value={v.micId ?? ''} onChange={(e) => void openMicrophone(e.target.value)} className={`mt-0.5 w-full rounded-[10px] border-[1.5px] border-black bg-white px-2.5 py-1.5 text-[13px] ${FOCUS}`}>
          {v.mics.length === 0 && <option value="">Default microphone</option>}
          {v.mics.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </label>
      <Meter stream={v.stream} />
      <div className="space-y-1">
        <p className="text-[12px] font-medium text-[#4A4E55]">The edit&apos;s sound while you record</p>
        <Choice label="The edit's sound while you record" value={v.monitor} options={MONITORS} onPick={setMonitor} />
        <p className="flex items-start gap-1.5 text-[12px] leading-snug text-[#6B6F76]"><Headphones size={13} className="mt-px shrink-0" aria-hidden />{v.monitor === 'mute' ? 'Wearing headphones? Choose Quieter or Full to hear the edit as you talk. Through speakers it would be recorded too.' : 'Use headphones: through speakers the edit is recorded into your voice and sounds like an echo.'}</p>
      </div>
      <label className={`flex items-start gap-2 text-[13px] ${range ? '' : 'text-[#6B6F76]'}`}>
        <input type="checkbox" data-testid="edit-voiceover-replace" className={`${CHECKBOX} mt-0.5`} disabled={!range} checked={Boolean(range) && v.replace} onChange={(e) => setReplaceChoice(e.target.checked)} />
        <span>Replace the selection{range ? ` (${timecode(range.from)} to ${timecode(range.to)})` : ''}
          <span className="block text-[12px] text-[#6B6F76]">{range ? 'Records over just that part and mutes what the people say there. Stops at its end.' : 'Drag across the timeline to pick a part to record over.'}</span>
        </span>
      </label>
    </div>
  );
}

function Live({ v }: { v: VoiceState }) {
  return (
    <div className="mt-3 space-y-2">
      {v.phase === 'countdown' ? (
        <p role="status" aria-live="assertive" className="text-[14px] font-semibold">Recording starts in <span className="tabular-nums">{v.count}</span>… <span className="font-normal text-[#6B6F76]">Esc cancels</span></p>
      ) : (
        <p role="status" data-testid="edit-voiceover-status" className="flex items-center gap-2 text-[14px] font-semibold">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#FF3B1F]" aria-hidden />
          {v.waiting ? 'Waiting for the video to load. Recording is paused.' : <span className="tabular-nums">Recording {timecode(v.seconds)}</span>}
        </p>
      )}
      <Meter stream={v.stream} />
      <button type="button" data-testid="edit-voiceover-stop-card" onClick={() => stop()} className={`${BTN_SECONDARY} w-full`}><Square size={12} fill="currentColor" aria-hidden /> {v.phase === 'countdown' ? 'Cancel' : 'Stop'} <span className="text-[12px] text-[#6B6F76]">Space</span></button>
    </div>
  );
}

function Actions({ editor, v }: { editor: Editor; v: VoiceState }) {
  const range = editor.selection?.kind === 'range';
  const t = useEditedTime(editor.player, 4);
  const lastHere = v.last?.editId === editor.editId && editor.store.doc.sounds.some((s) => s.id === v.last?.soundId);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" data-testid="edit-voiceover-record" onClick={() => void record()} className={BTN_PRIMARY_SM}>
        <span className="h-2.5 w-2.5 rounded-full bg-[#FF3B1F] ring-1 ring-black" aria-hidden /> {v.replace && range ? 'Record over selection' : `Record at ${timecode(t)}`}
      </button>
      {lastHere && <button type="button" data-testid="edit-voiceover-retake" onClick={() => void record(true)} title="Record the last take again; the new one replaces it" className={SMALL}><RotateCcw size={12} aria-hidden /> Retake</button>}
      <button type="button" onClick={closeMicrophone} className={SMALL}>Turn mic off</button>
    </div>
  );
}

export function VoiceoverCard({ editor }: { editor: Editor }) {
  const v = useVoiceover();
  const lib = useLibrary();
  const live = v.phase === 'countdown' || v.phase === 'recording';
  const uploading = v.phase === 'saving' ? lib.uploading[lib.uploading.length - 1] : undefined;
  return (
    <section aria-label="Record a voiceover" data-testid="edit-voiceover" data-phase={v.phase} className="rounded-[16px] border-[1.5px] border-black bg-white px-3 py-3">
      <div className="flex items-start gap-3">
        <Mic size={16} className="mt-0.5 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold leading-tight">Record a voiceover</p>
          <p className="mt-0.5 text-[12px] leading-snug text-[#4A4E55]">Talk over the edit while it plays from the playhead. The take becomes a sound row, heard here and in every export.</p>
        </div>
      </div>
      {(v.phase === 'idle' || v.phase === 'opening') && (
        <button type="button" data-testid="edit-voiceover-start" disabled={v.phase === 'opening'} onClick={() => void openMicrophone()} className={`${BTN_PRIMARY_SM} mt-3`}>
          {v.phase === 'opening' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Mic size={14} aria-hidden />} {v.phase === 'opening' ? 'Opening the microphone…' : 'Set up the microphone'}
        </button>
      )}
      {(v.phase === 'ready' || v.phase === 'saving') && <Setup editor={editor} v={v} />}
      {v.phase === 'ready' && <Actions editor={editor} v={v} />}
      {live && <Live v={v} />}
      {v.phase === 'saving' && (
        <p role="status" data-testid="edit-voiceover-saving" className="mt-3 flex items-center gap-2 text-[13px]"><Loader2 size={13} className="animate-spin" aria-hidden /> Saving the take{uploading ? `… ${Math.round(uploading.progress * 100)}%` : '…'}</p>
      )}
      <div className="mt-3 space-y-2 empty:hidden">
        <ProblemLine v={v} />
        <Recovered v={v} />
      </div>
    </section>
  );
}
