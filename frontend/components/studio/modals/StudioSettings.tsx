'use client';

import { Modal } from '@/components/cue/Modal';
import { useRecording } from '@/contexts/RecordingContext';
import type { RecordingQualitySettings } from '@/types/recording';

/**
 * Studio settings: only what changes the recording. Replaces "Quick settings"
 * and the six-tab "All settings", which held a title field the top bar already
 * shows, a recording-mode switch and a transcript language that nothing read,
 * and four "coming soon" tabs. Each person's own recording uses these.
 */

type Video = RecordingQualitySettings['videoQuality'];
type Audio = RecordingQualitySettings['audioQuality'];

const VIDEO: ReadonlyArray<{ value: Video; label: string; note: string }> = [
  { value: '4k', label: '4K', note: 'Largest files; needs a 4K camera' },
  { value: '1080p', label: '1080p', note: 'Best for most shows' },
  { value: '720p', label: '720p', note: 'Smaller files, slower computers' },
  { value: '480p', label: '480p', note: 'Weak computers only' },
];
const AUDIO: ReadonlyArray<{ value: Audio; label: string; note: string }> = [
  { value: 'lossless', label: 'Lossless', note: 'For heavy editing' },
  { value: 'maximum', label: '320 kbps', note: 'Music and sound design' },
  { value: 'high', label: '192 kbps', note: 'Best for most shows' },
  { value: 'voice', label: 'Voice', note: 'Talk only, smallest' },
];

function Choice<T extends string>({ name, options, value, onChange, disabled }: { name: string; options: ReadonlyArray<{ value: T; label: string; note: string }>; value: T; onChange: (v: T) => void; disabled: boolean }) {
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="mb-2 text-[14px] font-semibold text-black">{name}</legend>
      <div className="grid grid-cols-2 gap-2">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <label key={o.value} className={`cursor-pointer rounded-[14px] border-[1.5px] px-3 py-2.5 transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-black ${on ? 'border-black bg-[#C7F000]' : 'border-black/20 bg-white hover:border-black'} ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}>
              <input type="radio" name={name} value={o.value} checked={on} onChange={() => onChange(o.value)} className="sr-only" />
              <span className="block text-[14px] font-semibold text-black">{o.label}</span>
              <span className="block text-[12px] text-[#4A4E55]">{o.note}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function StudioSettings({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { isRecording, qualitySettings, updateQualitySettings } = useRecording();
  return (
    <Modal open={isOpen} onClose={onClose} title="Settings" description="How your own recording is saved. Each person records on their own computer." maxWidth="max-w-lg">
      <div className="space-y-5">
        {isRecording && <p role="status" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-black">Locked while recording. Change it before the next take.</p>}
        <Choice name="Video" options={VIDEO} value={qualitySettings.videoQuality} onChange={(v) => updateQualitySettings({ videoQuality: v })} disabled={isRecording} />
        <Choice name="Audio" options={AUDIO} value={qualitySettings.audioQuality} onChange={(v) => updateQualitySettings({ audioQuality: v })} disabled={isRecording} />
      </div>
    </Modal>
  );
}
