'use client';

import Link from 'next/link';
import type { Socket } from 'socket.io-client';
import { HIDDEN_SETUPS_LINE, usableSetups, useStudioSetups } from '@/components/studio/modals/SetupPicker';
import { LoadFailed } from '@/components/tape/states/LoadFailed';
import { FOCUS } from '@/components/tape/ui';

/**
 * "Plan the stream" with no setup in use (studio roles audit #1): the host
 * picks a setup right here and its scenes arrive for everyone, the same as a
 * pick in the Go live dialog. OBS: choosing a scene collection is what loads
 * its scenes; StreamYard: a brand applies to the stage the moment it is
 * picked, before or during the broadcast. One click, no second step.
 */
export function SceneSetupChoice({ socket, sessionId }: { socket: Socket | null; sessionId: string }) {
  const q = useStudioSetups();
  if (!q.data && q.error) return <LoadFailed error={q.error} what="your setups" onRetry={q.retry} compact />;
  if (!q.data) return <p className="text-[13px] text-[#4A4E55]">Loading your setups…</p>;
  // Only setups this host can use; a teammate's goes live from its owner's studio (studio leftovers #4).
  const listed = usableSetups(q.data)!;
  const withScenes = listed.usable.filter((s) => (s.scenes ?? 0) > 0);
  const hidden = listed.hidden > 0 ? <p className="text-[12px] text-[#4A4E55]">{HIDDEN_SETUPS_LINE(listed.hidden)}</p> : null;
  if (!withScenes.length) {
    return <div className="space-y-1"><p className="text-[13px] text-[#4A4E55]">None of your setups has scenes yet. <Link href="/dashboard/setups" target="_blank" className="font-medium text-black underline">Make scenes in Setups</Link>.</p>{hidden}</div>;
  }
  return (
    <section aria-label="Choose a setup" className="space-y-2">
      <p className="text-[13px] text-[#4A4E55]">No setup is in use. Pick one and its scenes show up here and on the stream.</p>
      <div className="flex flex-wrap gap-2">
        {withScenes.map((s) => (
          <button key={s.id} type="button" onClick={() => socket?.emit('scene:set', { sessionId, setupId: s.id })}
            className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[13px] font-medium hover:bg-[#F6F7F8] max-sm:min-h-11 ${FOCUS}`}>
            {s.name} <span className="text-[#4A4E55]">· {s.scenes} {s.scenes === 1 ? 'scene' : 'scenes'}</span>
          </button>
        ))}
      </div>
      {hidden}
    </section>
  );
}
