'use client';

import { Loader2, Radio } from 'lucide-react';
import { Editable } from '../../home/Editable';
import { renameSetup } from '../api';
import { useStartLive } from '../../golive/useStartLive';

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

/** The setup's name in the editor's title, renamed in place (a new setup is named after its template). */
export function SetupTitle({ setupId, name }: { setupId: string; name: string }) {
  return <Editable value={name} label="Setup name" showPencil className="text-[14px] text-[#4A4E55]" onSave={async (next) => Boolean(await renameSetup(setupId, next))} />;
}

/** Go live straight from the scenes being edited: the studio opens on this setup with the Go live dialog. */
export function EditorGoLive({ setupId, name, saved }: { setupId: string; name: string; saved: boolean }) {
  const { start, busy } = useStartLive();
  return (
    <button type="button" disabled={!saved || !!busy} onClick={() => void start({ setupId, name, live: true })}
      title={saved ? 'Open the studio with this setup and go live' : 'Saving your scenes first'}
      className={`ml-2 flex items-center gap-1.5 whitespace-nowrap rounded-full border-[1.5px] border-black px-3.5 py-1.5 text-[13px] font-semibold hover:bg-[#F1F2F4] disabled:opacity-50 ${FOCUS}`}>
      {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Radio size={14} aria-hidden />} Go live
    </button>
  );
}
