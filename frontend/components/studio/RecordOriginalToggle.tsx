'use client';

import { Switch } from '@/components/tape/settings/parts';
import { useRecordOriginalCamera } from '@/hooks/useRecordOriginalCamera';

/**
 * "Record my original camera" under the effects (Riverside keeps each person's
 * clean local camera for the edit; Zoom's cloud recording keeps the effect).
 * Default off: the recording is what people saw. Locked during a take so one
 * take never mixes the two.
 */
export function RecordOriginalToggle({ locked = false }: { locked?: boolean }) {
  const [on, setOn] = useRecordOriginalCamera();
  return (
    <section className="flex items-center justify-between gap-4 rounded-[18px] border-[1.5px] border-black bg-white px-4 py-3.5">
      <div>
        <p className="text-[15px] font-semibold">Record my original camera</p>
        <p className="text-[13px] text-[#4A4E55]">
          {locked ? 'Locked while recording. Change it before the next take.' : 'Your recording keeps your real background for editing. People in the call still see the effect.'}
        </p>
      </div>
      <span className={locked ? 'pointer-events-none opacity-50' : undefined} aria-disabled={locked || undefined}>
        <Switch label="Record my original camera" on={on} onChange={(v) => { if (!locked) setOn(v); }} />
      </span>
    </section>
  );
}
