'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { SpeakerView } from '@/lib/edit/speakers';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT } from '@/components/tape/ui';

/**
 * Naming a speaker and saying two speakers are the same person. Otter and
 * Descript both rename from the speaker label itself and apply the name to
 * every turn of that speaker at once, and both offer a merge for when
 * speech-to-text split one voice in two; Descript keeps the original label
 * underneath. Same here: the label the words carry never changes, only what
 * is shown for it, so a merge can be split off again.
 */

export interface SpeakerEditorProps {
  speaker: SpeakerView;
  /** The other speakers of the same take. */
  others: ReadonlyArray<SpeakerView>;
  busy?: boolean;
  onRename: (name: string | null) => void;
  /** `id` is the same person as `into`; null splits it off again. */
  onMerge: (into: string | null) => void;
  onClose: () => void;
}

export function SpeakerEditor({ speaker, others, busy, onRename, onMerge, onClose }: SpeakerEditorProps) {
  const uid = useId();
  const [name, setName] = useState(speaker.name);
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const clean = name.replace(/\s+/g, ' ').trim();
  const save = () => { if (busy) return; if (clean === speaker.name) { onClose(); return; } onRename(clean || null); };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); save(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
  };
  const mergedInto = speaker.sameAs ? others.find((o) => o.id === speaker.sameAs) : undefined;
  // One person per name in the list: speakers already merged together show once.
  const targets = others.filter((o) => !o.sameAs && o.id !== speaker.sameAs);
  return (
    <div data-testid="speaker-editor" className="space-y-2.5 border-t border-[#E3E5E8] bg-white p-2.5" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <label htmlFor={`${uid}-name`} className="block text-[12px] font-medium text-[#4A4E55]">
        Name for every turn of this speaker{speaker.name !== speaker.id ? ` (heard as “${speaker.id}”)` : ''}
      </label>
      <div className="flex gap-2">
        <input id={`${uid}-name`} ref={input} data-testid="speaker-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onKeyDown={onKeyDown} placeholder={speaker.id} className={`${INPUT} !py-1.5 !text-[14px]`} />
        <button type="button" data-testid="speaker-save" disabled={busy} onClick={save} className={`${BTN_PRIMARY_SM} !px-3 !text-[13px]`}>Save</button>
      </div>
      {mergedInto ? (
        <button type="button" data-testid="speaker-split" disabled={busy} onClick={() => onMerge(null)} className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`}>Not the same person as {mergedInto.name}</button>
      ) : targets.length > 0 && (
        <div>
          <p className="mb-1 text-[12px] font-medium text-[#4A4E55]">These are the same person:</p>
          <div className="flex flex-wrap gap-1.5">
            {targets.map((o) => (
              <button key={o.id} type="button" data-testid="speaker-merge" disabled={busy} onClick={() => onMerge(o.id)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}>
                {speaker.name} is {o.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="flex justify-end">
        <button type="button" onClick={onClose} className={`rounded-full px-2 py-1 text-[13px] text-[#4A4E55] hover:bg-[#F6F7F8] ${FOCUS}`}>Close</button>
      </div>
    </div>
  );
}
