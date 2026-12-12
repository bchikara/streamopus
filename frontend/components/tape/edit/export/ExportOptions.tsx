'use client';

import { Check, HardDrive } from 'lucide-react';
import { CODECS, codecsOffered, GIF_RATES, GIF_WIDTHS, PRESETS, presetText, QUALITIES, qualityHint, rangeText, rateHint, rateOptions, stamp, type Codec, type EditedRange, type GifRate, type GifWidth, type Preset, type PresetId, type Quality, type RateChoice } from '@/lib/edit/exportOptions';
import { clock, TIMELINE_FORMATS, type TimelineFormat } from '@/lib/edit/exports';
import { FOCUS } from '../../ui';
import { Choice } from './Choice';

/**
 * The export sheet's options beyond the kind of file (lib/edit/exportOptions.ts has the rules and the research).
 * Presets are CapCut's one-click platform choices and Descript's "Publish to YouTube" settings: one click sets the
 * canvas, resolution, frame rate and loudness, the line under them says exactly what was set, and every detail
 * below stays editable. A part of the edit is Descript's "Current selection" export: the selection on the
 * timeline, never typed times. Frame rate is Descript's composition rate, with what the footage can give said
 * next to it instead of a greyed-out option nobody can explain.
 */

const LABEL = 'text-[13px] font-semibold text-black';
const HINT = 'text-[13px] leading-snug text-[#4A4E55]';
const PILL = `inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8] aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;

export function PresetRow({ active, onPick, chapters }: { active: PresetId | null; onPick: (p: Preset) => void; chapters: boolean }) {
  const shown = PRESETS.find((p) => p.id === active);
  return (
    <div className="space-y-1.5">
      <p className={LABEL}>Made for</p>
      <div role="group" aria-label="Presets" className="flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button key={p.id} type="button" data-preset={p.id} aria-pressed={p.id === active} onClick={() => onPick(p)} className={PILL}>
            {p.id === active && <Check size={13} strokeWidth={3} aria-hidden />}{p.label} <span className="opacity-70">{p.short}</span>
          </button>
        ))}
      </div>
      <p data-testid="export-preset-hint" className={HINT}>{shown ? presetText(shown, chapters) : 'Pick where the file is going, or set the details yourself below.'}</p>
    </div>
  );
}

/** Whole edit or the part picked on the timeline. Without a pick, says how to make one. */
export function PartPicker({ range, part, onPart, total, forGif = false }: { range: EditedRange | null; part: boolean; onPart: (part: boolean) => void; total: number; forGif?: boolean }) {
  return (
    <div className="space-y-1.5">
      <p className={LABEL}>Part</p>
      {range ? (
        <Choice label="Part" value={part ? 'part' : 'all'} onPick={(v) => onPart(v === 'part')} options={[
          { id: 'all', label: `Whole edit (${clock(total)})` }, { id: 'part', label: `Selection (${rangeText(range)})` },
        ]} />
      ) : (
        <p data-testid="export-part-hint" className={HINT}>{forGif ? '' : 'The whole edit. '}To export only part of it, close this, select the part on the timeline (drag across it, or click a clip), then export.</p>
      )}
    </div>
  );
}

export function RatePicker({ value, onPick, source }: { value: RateChoice; onPick: (r: RateChoice) => void; source: number | null }) {
  return (
    <div className="space-y-1.5">
      <p className={LABEL}>Frame rate</p>
      <Choice label="Frame rate" value={value} options={rateOptions(source)} onPick={onPick} />
      <p data-testid="export-rate-hint" className={HINT}>{rateHint(value, source)}</p>
    </div>
  );
}

interface CodecPickerProps {
  codec: Codec; quality: Quality; onCodec: (c: Codec) => void; onQuality: (q: Quality) => void; offered: Codec[] | null; estimate: string;
  /** Separate tracks offer fewer (H.264 as recorded, ProRes, DNxHR). */ only?: readonly Codec[];
  /** Codecs the plan does not include, and the one line that says where they are. */ locked?: readonly Codec[]; lockedWhy?: string;
  /** How big and slow an editing codec or a very large file will be (exportOptions sizeWarning). */ warning?: string | null;
}

/**
 * Codec and quality of a video (lib/edit/exportOptions.ts has the research). Premiere's and Resolve's delivery
 * pages: the format first with what it is for, then one quality word, then the size it will come to. An editing
 * codec says how big and how slow before you start (Resolve's estimated file size); one the plan does not include
 * stays visible, marked with its plan, and says where it is instead of hiding (Descript's locked export options).
 */
export function CodecPicker({ codec, quality, onCodec, onQuality, offered, estimate, only, locked = [], lockedWhy, warning }: CodecPickerProps) {
  const options = codecsOffered(offered).filter((c) => !only || only.includes(c.id));
  const isLocked = locked.includes(codec);
  const withQuality = !only || codec !== 'h264';
  return (
    <>
      <div className="space-y-1.5">
        <p className={LABEL}>Format</p>
        <Choice label="Format" value={codec} options={options.map((c) => ({ id: c.id, label: locked.includes(c.id) ? `${c.label} (Pro)` : c.label }))} onPick={onCodec} />
        <p data-testid="export-codec-hint" className={HINT}>{only && codec === 'h264' ? 'As recorded, in MP4. Choose ProRes or DNxHR for files an editing app takes without re-encoding.' : CODECS.find((c) => c.id === codec)?.hint}</p>
        {isLocked && <p role="note" data-testid="export-codec-locked" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-black">{lockedWhy ?? 'This file type is not on your plan.'}</p>}
      </div>
      {withQuality && (
        <div className="space-y-1.5">
          <p className={LABEL}>Quality</p>
          <Choice label="Quality" value={quality} options={QUALITIES} onPick={onQuality} />
          <p data-testid="export-quality-hint" className={HINT}>{qualityHint(codec, quality)} <span data-testid="export-size-estimate">Size: {estimate}.</span></p>
        </div>
      )}
      {warning && !isLocked && <p data-testid="export-size-warning" className="flex gap-2 rounded-[14px] border-[1.5px] border-black bg-white px-3.5 py-2.5 text-[13px] leading-snug"><HardDrive size={15} className="mt-0.5 shrink-0" aria-hidden /><span>{warning}</span></p>}
    </>
  );
}

export function GifSettings({ rate, width, onRate, onWidth, size, estimate }: { rate: GifRate; width: GifWidth; onRate: (r: GifRate) => void; onWidth: (w: GifWidth) => void; size: string; estimate: string }) {
  return (
    <>
      <div className="space-y-1.5">
        <p className={LABEL}>Size</p>
        <Choice label="GIF size" value={width} options={GIF_WIDTHS} onPick={onWidth} />
        <p className={HINT}>{size} pixels, {estimate}. GIFs have no sound and loop.</p>
      </div>
      <div className="space-y-1.5">
        <p className={LABEL}>Frames per second</p>
        <Choice label="GIF frame rate" value={rate} options={GIF_RATES} onPick={onRate} />
        <p className={HINT}>15 is smooth enough for talking and keeps the file small; 25 for fast motion.</p>
      </div>
    </>
  );
}

export function StillNote({ at }: { at: number }) {
  return <p data-testid="export-still-hint" className={HINT}>The frame at the playhead ({stamp(at, true)}), as a PNG at full size with everything drawn as in the video. To pick another frame, close this and move the playhead.</p>;
}

export function ChaptersToggle({ on, onChange, count }: { on: boolean; onChange: (on: boolean) => void; count: number }) {
  return (
    <label className="flex items-start gap-2.5 text-[13px] leading-snug">
      <input type="checkbox" data-testid="export-chapters" checked={on} onChange={(e) => onChange(e.target.checked)} className={`mt-0.5 h-4 w-4 accent-black ${FOCUS}`} />
      <span><span className="font-semibold">Add chapters to the file</span> <span className="text-[#4A4E55]">({count} in this take, placed where they play in the edit; cut ones are left out). Players and podcast apps show them.</span></span>
    </label>
  );
}

/**
 * A timeline for another editor. Descript's and Riverside's "Export timeline" (XML for Premiere and Resolve, FCPXML
 * for Final Cut): pick the editor; the media is linked by default (originals can be many gigabytes), with copying it
 * into the export as a choice.
 */
export function TimelineSettings({ format, onFormat, withMedia, onMedia }: { format: TimelineFormat; onFormat: (f: TimelineFormat) => void; withMedia: boolean; onMedia: (on: boolean) => void }) {
  return (
    <div className="space-y-2">
      <p className={LABEL}>Editor</p>
      <Choice label="Timeline file" value={format} options={TIMELINE_FORMATS} onPick={onFormat} />
      <p data-testid="export-timeline-hint" className={HINT}>{TIMELINE_FORMATS.find((f) => f.id === format)?.hint} Each person gets their own tracks with this edit&apos;s cuts, speed changes, markers and chapters, to the frame.</p>
      <label className="flex items-start gap-2.5 text-[13px] leading-snug">
        <input type="checkbox" data-testid="export-timeline-media" checked={withMedia} onChange={(e) => onMedia(e.target.checked)} className={`mt-0.5 h-4 w-4 accent-black ${FOCUS}`} />
        <span><span className="font-semibold">Download media too</span> <span className="text-[#4A4E55]">(copies every original file into the export; large). Without it, a list with a download link per file comes with the timeline, good for 7 days.</span></span>
      </label>
    </div>
  );
}
