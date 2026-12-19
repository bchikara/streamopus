'use client';

import { FOCUS } from '../../ui';
import type { Clash } from './useRebase';

/**
 * Shown when someone else saved a change to the same part this editor was
 * changing (collab-coediting, phase 1). Their version is already saved, so
 * it stays (no edit ever silently replaces another person's save); this
 * line says so in one sentence and keeps "Use mine" one click away, which
 * puts this person's version of that part on top as a normal change everyone
 * sees. Not a modal: editing goes on (Google Docs' and Figma's rule that a
 * routine collaboration event never blocks the canvas).
 */
export function ClashBar({ clash, onMine, onDismiss }: { clash: Clash; onMine: () => void; onDismiss: () => void }) {
  return (
    <div role="status" data-testid="edit-clash" className="flex shrink-0 items-center gap-3 border-b border-[#E3E5E8] bg-[#F6F7F8] px-4 py-2 text-[13px] text-black">
      <span className="flex-1">{clash.by} changed {clash.parts} at the same time as you. Their version is saved and shown; yours is kept here.</span>
      <button type="button" onClick={onMine} className={`rounded-full border-2 border-black bg-[#C7F000] px-3 py-1 font-semibold text-black ${FOCUS}`}>Use mine</button>
      <button type="button" onClick={onDismiss} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1 font-medium text-black ${FOCUS}`}>Keep theirs</button>
    </div>
  );
}
