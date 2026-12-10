'use client';

import type { CSSProperties } from 'react';
import {
  CAPTION_LINE_HEIGHT, CLIP_CAPTION_PRESETS, activeWordAt, cueAt, cueSpans, fillAt, popScale,
  type CaptionCue, type CaptionLayout, type ClipCaptionChoice, type ClipCaptionPreset,
} from '@/lib/clips/clipCaptions';
import type { CropFrame } from '@/lib/clips/adjust';
import { SEGMENT, SEGMENTED } from '../ui';

/**
 * Animated captions for a clip: the style picker and the live preview drawn
 * over the player. The preview reads the same cues, word turns, pop curve and
 * karaoke grid as the ASS file the renderer burns (lib/clips/clipCaptions.ts,
 * the backend's twin), placed by the same layout numbers, so what plays here
 * is what the file shows.
 *
 * Reference: Submagic and Opus Clip (pick a caption template beside the
 * preview, the spoken word in an accent colour with a pop), CapCut (karaoke
 * fill), the Captions app (calm two-line phrases). One row of styles, Off
 * first; no dialog, the choice is saved like every other change.
 */

export interface ClipCaptionView { preset: ClipCaptionPreset; cues: CaptionCue[]; layout: CaptionLayout }

interface RowProps { value: ClipCaptionChoice; locked: boolean; phrases: number; onChange: (next: ClipCaptionChoice) => void }

/** Off, then one button per style; a line on what happens with the choice. */
export function CaptionsRow({ value, locked, phrases, onChange }: RowProps) {
  const options: Array<{ id: ClipCaptionChoice; label: string }> = [{ id: 'off', label: 'Off' }, ...CLIP_CAPTION_PRESETS.map((p) => ({ id: p.id, label: p.label }))];
  const note = value === 'off' ? 'No captions in the file.'
    : phrases === 0 ? 'No words were heard in this part, so nothing will show.'
      : 'Burned into every shape. Words light up as they are said.';
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="clip-captions">
      <span className="text-[13px] text-[#4A4E55]">Captions</span>
      <div role="group" aria-label="Captions" className={`${SEGMENTED} flex-wrap`}>
        {options.map((o) => (
          <button key={o.id} type="button" data-caption={o.id} disabled={locked} aria-pressed={value === o.id} onClick={() => onChange(o.id)} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{o.label}</button>
        ))}
      </div>
      <span className="w-full text-[12px] text-[#6B6F76]" role="status">{note}</span>
    </div>
  );
}

const pct = (n: number) => `${(n * 100).toFixed(3)}%`;

/** How one word is drawn at clip time `t`, by the preset's motion. */
function wordStyle(preset: ClipCaptionPreset, cue: CaptionCue, index: number, active: number, t: number): CSSProperties {
  if (preset.motion === 'fill') {
    const p = fillAt(cue, index, t) * 100;
    return {
      backgroundImage: `linear-gradient(90deg, ${preset.active} ${p.toFixed(2)}%, ${preset.text} ${p.toFixed(2)}%)`,
      WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent',
    };
  }
  if (index !== active) return {};
  if (preset.motion === 'bold') return { fontWeight: 700 };
  if (preset.motion === 'color') return { color: preset.active };
  const span = cueSpans(cue)[index];
  return { color: preset.active, display: 'inline-block', transform: `scale(${(popScale(t - span.start) / 100).toFixed(3)})`, transformOrigin: '50% 80%' };
}

interface OverlayProps {
  view: ClipCaptionView;
  /** Clip seconds. */
  t: number;
  /** The part of the stage the made picture covers (the crop frame in the whole picture), as fractions. */
  box: CropFrame;
}

/** The phrase on screen at `t`, laid out as libass lays it out in the made file. */
export function CaptionOverlay({ view, t, box }: OverlayProps) {
  const { preset, cues, layout } = view;
  const cue = cueAt(cues, t);
  const active = cue ? activeWordAt(cue, t) : -1;
  const em = (layout.fontSize * (cue?.scale ?? 1)) / layout.width;
  const stroke = preset.box ? 0 : preset.stroke;
  const text: CSSProperties = {
    position: 'absolute', left: pct(layout.marginL / layout.width), right: pct(layout.marginR / layout.width), bottom: pct(layout.marginV / layout.height),
    textAlign: 'center', fontSize: `${(em * 100).toFixed(3)}cqw`, lineHeight: CAPTION_LINE_HEIGHT,
    fontFamily: 'var(--font-inter), Inter, Helvetica, Arial, sans-serif', fontWeight: preset.bold ? 700 : 400, color: preset.text,
    WebkitTextStroke: stroke ? `${(stroke * 2).toFixed(3)}em ${preset.outline}` : undefined, paintOrder: 'stroke fill',
    textShadow: preset.shadow ? '0.05em 0.05em 0 rgba(0,0,0,0.62)' : undefined, whiteSpace: 'nowrap',
  };
  let n = 0;
  return (
    <div
      aria-hidden data-testid="clip-captions-overlay" data-style={preset.id} data-cue={cue ? cues.indexOf(cue) : -1} data-active={active}
      className="pointer-events-none absolute overflow-hidden"
      style={{ left: pct(box.left), top: pct(box.top), width: pct(box.width), height: pct(box.height), containerType: 'size' }}
    >
      {cue && (
        <div style={text}>
          {cue.lines.map((line, li) => (
            // Each line finds its direction from its first letter, as libass does with Encoding -1 (ENCODING_AUTO_DIRECTION).
            <div key={li} dir="auto">
              <span style={preset.box ? { background: preset.box, padding: '0 0.22em', boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' } : undefined}>
                {line.map((w, wi) => {
                  const index = n++;
                  return (
                    <span key={wi}>
                      {wi > 0 ? ' ' : ''}
                      <span data-word={index} style={wordStyle(preset, cue, index, active, t)}>{preset.upper ? w.text.toUpperCase() : w.text}</span>
                    </span>
                  );
                })}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
