'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ExternalLink, Pencil } from 'lucide-react';
import type { LiveScene } from '@/lib/studio/routing';
import { sourceKey } from '@/lib/stage/scene';
import { expectsShare } from '@/lib/stage/noShare';
import { watchLevel } from '@/lib/audio/levelMeter';
import { PLACEHOLDER_HANDLE, scenesHavePlaceholder } from '@/lib/stage/placeholderHandle';

/**
 * The last look before going live, at the top of the Go live dialog. Built
 * from what goes wrong on real first streams: a black screen or no sound
 * (OBS forum, Uscreen support: a muted mic or an unplugged source), the wrong
 * scene on air, and keys missing (StreamYard's first-stream checklist). The
 * mic check listens for real sound rather than trusting the mute button;
 * YouTube's Live Control Room shows the same "is it working" view before you
 * go public. Nothing here blocks Go live: it says what to look at.
 */

export interface PreflightInput {
  micOn: boolean;
  cameraOn: boolean;
  micStream: MediaStream | null;
  scene: LiveScene | null;
  /** Scene devices this computer could not open. */
  failed: string[];
  /** Scene sources waiting for a pick (a screen or window to share). */
  needs: string[];
  /** Picked sources being shared now ('display' = a screen). */
  sharing?: string[];
  onScene: (sceneId: string) => void;
  /** Opens the studio's own scene editor (studio leftovers #5). Without it the scenes are not editable from here. */
  onEditScenes?: () => void;
}

/**
 * Scenes made around a shared screen (a pack's Live) while no screen is
 * shared: viewers get the people in that frame instead (lib/stage/noShare.ts).
 * A warning, never a block (audit 2026-12-04 #5).
 */
const screenWaiting = (scene: LiveScene | null, sharing: string[]): string[] => (!scene || sharing.includes('display') ? [] : scene.scenes.filter(expectsShare).map((s) => s.name));

function ScreenExpected({ waiting }: { waiting: string[] }) {
  if (!waiting.length) return null;
  return (
    <Row ok={false} title={`${waiting.join(', ')} ${waiting.length === 1 ? 'expects' : 'expect'} a screen share`}>
      Nothing is shared yet, so viewers see the people in that frame. Share your screen from the Share button or the Scenes tab when you switch to it.
    </Row>
  );
}

const HOLDING = /starting|soon|brb|be right back|intermission|break|pause/i;
export const isHoldingScene = (name?: string) => Boolean(name && HOLDING.test(name));

/** Has the mic picked up real sound in the last few seconds? */
function useHearing(stream: MediaStream | null, on: boolean): { level: number; heard: boolean } {
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState(false);
  const lastLoud = useRef(0);
  useEffect(() => {
    const track = stream?.getAudioTracks()[0];
    if (!on || !track || track.readyState !== 'live') { setLevel(0); setHeard(false); return; }
    // The page's shared meter (lib/audio/levelMeter.ts), ~15 readings a second.
    return watchLevel(track, (rms) => {
      const l = Math.min(1, rms * 8);
      setLevel(Math.round(l * 20) / 20);
      if (l > 0.08) lastLoud.current = Date.now();
      setHeard(Date.now() - lastLoud.current < 4000);
    });
  }, [stream, on]);
  return { level, heard };
}

function Row({ ok, title, children }: { ok: boolean; title: string; children?: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 px-3.5 py-3">
      <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${ok ? 'bg-[#C7F000]' : 'bg-[#FFE7A3]'}`} aria-hidden>
        {ok ? <Check size={12} strokeWidth={3} /> : <AlertTriangle size={11} strokeWidth={2.5} />}
      </span>
      <div className="min-w-0 flex-1 break-words">
        <p className="text-[14px] font-semibold">{title}<span className="sr-only">{ok ? ' (ready)' : ' (check this)'}</span></p>
        {children && <div className="mt-0.5 text-[13px] text-[#4A4E55]">{children}</div>}
      </div>
    </li>
  );
}

export function GoLiveChecks({ micOn, cameraOn, micStream, scene, failed, needs, sharing = [], onScene, onEditScenes }: PreflightInput) {
  const { level, heard } = useHearing(micStream, micOn);
  const active = scene?.active;
  // Name the layer ("Video capture"), never the device id, as the stage does.
  const missing = Array.from(new Set((active?.layers ?? []).filter((l) => l.visible && failed.includes(sourceKey(l) ?? '')).map((l) => l.name)));
  const sourcesOk = failed.length === 0 && needs.length === 0;
  // The packs' stand-in handle stays off the stream; say so before air (studio roles audit #10).
  const placeholder = Boolean(scene && scenesHavePlaceholder(scene.scenes));
  const waiting = screenWaiting(scene, sharing);
  const notes = [
    !micOn || !heard ? 1 : 0,
    !sourcesOk ? 1 : 0,
    placeholder ? 1 : 0,
    waiting.length ? 1 : 0,
  ].reduce((a, b) => a + b, 0);

  return (
    <section aria-label="Before you go live" className="space-y-2">
      <p className="text-[14px] font-semibold">Before you go live{notes > 0 && <span className="ml-2 font-normal text-[#6B6F76]">{notes} to look at</span>}</p>
      <ul className="tape-list divide-y divide-black/10 rounded-[16px] border-[1.5px] border-black">
        {!micOn ? (
          <Row ok={false} title="Your mic is off">Viewers will not hear you. Turn it on in the bar below, or go live muted on purpose.</Row>
        ) : (
          <Row ok={heard} title={heard ? 'Mic is picking you up' : 'Say something to check your mic'}>
            <span className="mt-1 flex h-1.5 w-40 overflow-hidden rounded-full bg-[#E3E5E8]" role="meter" aria-label="Mic level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
              <span className="h-full rounded-full bg-black transition-[width] duration-100" style={{ width: `${Math.round(level * 100)}%` }} />
            </span>
          </Row>
        )}
        <Row ok={cameraOn} title={cameraOn ? 'Camera is on' : 'Your camera is off'}>{!cameraOn && 'Fine for a screen-only show; otherwise turn it on below.'}</Row>
        {scene ? (
          <Row ok={sourcesOk} title={`Opens on: ${active?.name ?? 'first scene'}`}>
            {scene.scenes.length > 1 && (
              <span className="mt-1.5 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Opening scene">
                {scene.scenes.map((s) => (
                  <button key={s.id} type="button" role="radio" aria-checked={s.id === active?.id} onClick={() => onScene(s.id)}
                    className={`rounded-full border-[1.5px] px-2.5 py-0.5 text-[12px] font-medium ${s.id === active?.id ? 'border-black bg-black text-white' : 'border-[#C9CDD2] bg-white text-black hover:border-black'}`}>{s.name}</button>
                ))}
              </span>
            )}
            {failed.length > 0 && <span className="mt-1 block break-words">{missing.length ? `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'}` : 'A device in this scene is'} not connected to this computer, so that part of the scene will be empty. Plug it in, or pick another device in the scene.</span>}
            {needs.length > 0 && <span className="mt-1 block">This scene shows a screen or window you have not picked yet. Pick it from the stage first.</span>}
            {isHoldingScene(active?.name) && <span className="mt-1 block">A holding scene: switch to your main scene when you start. Cue reminds you while it is up.</span>}
            {onEditScenes && (
              <button type="button" onClick={onEditScenes} data-testid="go-live-edit-scenes" className="mt-1 inline-flex items-center gap-1 font-medium text-black underline underline-offset-2">
                <Pencil size={12} aria-hidden /> Edit scenes
              </button>
            )}
          </Row>
        ) : null}
        {scene && placeholder && (
          <Row ok={false} title="Your handle is still the placeholder">
            {PLACEHOLDER_HANDLE} is left off the stream, so viewers see no handle. <a href={`/dashboard/setups?setup=${scene.setupId}&mode=look`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-black underline underline-offset-2">Add yours in Look <ExternalLink size={12} aria-hidden /></a>
          </Row>
        )}
        <ScreenExpected waiting={waiting} />
        {!scene && (
          <Row ok title="Shows the people on stage">No setup is in use, so the stream shows everyone on stage as tiles.</Row>
        )}
      </ul>
    </section>
  );
}
