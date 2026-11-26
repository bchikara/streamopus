'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Focus, MonitorUp, MonitorX, SlidersHorizontal } from 'lucide-react';
import { useStageState } from '@/lib/studio/stageStore';
import { personItems, type PersonAction, type StudioRole } from '@/lib/studio/attendeeControls';
import { BTN_SECONDARY, FOCUS, MENU, MENU_ITEM } from '@/components/tape/ui';

/**
 * Per-person stage controls for the host and producers (tracker
 * web-attendee-controls). Reference: Zoom's participant row ("Spotlight for
 * everyone", "Allow to share") and StreamYard's one-click "Add to stream" /
 * "Remove from stream" on each person. On a People row: one click to bring
 * someone on or send them backstage, the rest in a small menu. On a stage
 * tile: Spotlight and Presenter as two direct buttons next to Backstage.
 */

interface Props {
  userId: string;
  name: string;
  targetRole: StudioRole;
  viewer: StudioRole;
  live: boolean;
  onAction: (action: PersonAction, userId: string) => void;
}

function useFacts(userId: string) {
  const state = useStageState();
  return {
    onStage: Boolean(state && (state.stage.includes(userId) || state.hostId === userId)),
    spotlit: state?.spotlight === userId,
    presenter: (state?.presenters ?? []).includes(userId),
    handUp: (state?.hands ?? []).some((h) => h.userId === userId),
  };
}

const SMALL = '!px-3 !py-1 !text-[13px] max-sm:min-h-11';

/** People row: the stage toggle as a button, then a menu for spotlight, presenter, lower hand. */
export function PersonControls({ userId, name, targetRole, viewer, live, onAction }: Props) {
  const facts = useFacts(userId);
  const items = personItems({ viewer, targetRole, live, ...facts });
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  if (!items.length) return null;
  const stageItem = items.find((x) => x.action === 'bring-on' || x.action === 'backstage');
  const rest = items.filter((x) => x !== stageItem);
  return (
    <div ref={ref} className="relative flex shrink-0 items-center gap-1">
      {stageItem && (
        <button type="button" data-testid="person-stage-toggle" onClick={() => onAction(stageItem.action, userId)} title={stageItem.hint} aria-label={`${stageItem.label}: ${name}`} className={`${BTN_SECONDARY} ${SMALL}`}>
          {stageItem.action === 'bring-on' ? <ArrowUp size={14} /> : <ArrowDown size={14} />}{stageItem.action === 'bring-on' ? 'Bring on' : 'Backstage'}
        </button>
      )}
      {rest.length > 0 && (
        <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} aria-label={`Stage controls for ${name}`} data-testid="person-controls"
          className={`grid h-7 w-7 max-sm:h-11 max-sm:w-11 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}>
          <SlidersHorizontal size={15} />
        </button>
      )}
      {open && (
        <div role="menu" className={`absolute right-0 top-full z-50 mt-1 w-56 ${MENU}`}>
          {rest.map((x) => (
            <button key={x.action} role="menuitem" type="button" onClick={() => { setOpen(false); onAction(x.action, userId); }} className={`${MENU_ITEM} flex-col !items-start !gap-0`}>
              <span>{x.label}</span>
              {x.hint && <span className="text-[12px] text-[#4A4E55]">{x.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Stage tile: Spotlight and Presenter, styled like the tile's other hover buttons (`btn`). */
export function TileControls({ userId, name, btn, onAction }: { userId: string; name: string; btn: string; onAction: (action: PersonAction, userId: string) => void }) {
  const { spotlit, presenter } = useFacts(userId);
  return (
    <>
      <button type="button" data-testid="tile-spotlight" onClick={() => onAction(spotlit ? 'clear-spotlight' : 'spotlight', userId)} aria-pressed={spotlit}
        title={spotlit ? 'Clear the spotlight. The stream shows everyone again.' : `Spotlight ${name}. The stream shows only them until you clear it.`}
        className={`${btn} ${spotlit ? '!bg-[#C7F000] !text-black' : ''}`}>
        <Focus className="h-3.5 w-3.5" /> {spotlit ? 'Spotlit' : 'Spotlight'}
      </button>
      <button type="button" data-testid="tile-presenter" onClick={() => onAction(presenter ? 'remove-presenter' : 'make-presenter', userId)} aria-pressed={presenter}
        aria-label={presenter ? `Remove ${name} as presenter` : `Make ${name} a presenter`}
        title={presenter ? `Remove ${name} as presenter. Screen sharing follows the guest rules again.` : `Make ${name} a presenter: they can share their screen.`}
        className={btn}>
        {presenter ? <MonitorX className="h-3.5 w-3.5" /> : <MonitorUp className="h-3.5 w-3.5" />}
      </button>
    </>
  );
}
