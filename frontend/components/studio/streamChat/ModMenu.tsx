'use client';

import { useEffect, useRef, useState } from 'react';
import { Ban, Clock, MoreHorizontal, ShieldCheck, Trash2 } from 'lucide-react';
import { FOCUS, MENU, MENU_ITEM, TAP } from '@/components/tape/ui';
import { PLATFORM_LABEL, TIMEOUT_MIN, modMenu, type ModAction, type PlatformStatus, type StreamChatMessage } from '@/lib/studio/streamChat';

/**
 * The moderation menu on one viewer message. References:
 * - YouTube Studio live chat: a "more" menu on the message holds Remove,
 *   Put user in timeout and Hide user; the message itself stays where it was.
 * - Twitch mod view: delete, timeout and ban act on the message in place,
 *   with a short fixed timeout as the quick choice.
 * - StreamYard: moderation only where the platform's API allows; the rest is
 *   shown greyed with the reason instead of failing after a click.
 * So: one small menu, the three actions named for the platform, greyed with
 * one calm line when the platform or permission does not allow them, and an
 * "Allow moderation" link when asking for permission would fix it (the
 * connect opens in a new tab, the show keeps running). Ban is the one action
 * that asks again in place (it cannot be undone from Cue); nothing blocks.
 * After it went through the row says what happened (AudienceRow).
 */

interface Props {
  m: StreamChatMessage;
  statuses: PlatformStatus[];
  busy: boolean;
  btn: string;
  onAct: (action: ModAction) => void;
  onAllow: (platform: 'youtube' | 'twitch' | 'facebook') => void;
}

function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('mousedown', on);
    document.addEventListener('keydown', on);
    return () => { document.removeEventListener('mousedown', on); document.removeEventListener('keydown', on); };
  }, [open, close]);
  return ref;
}

export function ModMenu({ m, statuses, busy, btn, onAct, onAllow }: Props) {
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const close = () => { setOpen(false); setSure(false); };
  const ref = useDismiss(open, close);
  const menu = modMenu(m, statuses);
  const where = PLATFORM_LABEL[m.platform];
  const pick = (a: ModAction) => {
    if (a === 'ban' && !sure) { setSure(true); return; }
    close();
    onAct(a);
  };
  const items: Array<{ a: ModAction; label: string; Icon: typeof Trash2 }> = [
    { a: 'delete', label: `Delete on ${where}`, Icon: Trash2 },
    { a: 'timeout', label: `Time out ${m.author} for ${TIMEOUT_MIN} min`, Icon: Clock },
    { a: 'ban', label: sure ? `Ban ${m.author}? Press again` : `Ban ${m.author}`, Icon: Ban },
  ];
  return (
    <div ref={ref} className="relative">
      <button type="button" className={btn} disabled={busy} onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} aria-label={`Moderate ${m.author}'s message`} title="Moderate" data-testid="streamchat-mod">
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" aria-label={`Moderate on ${where}`} className={`absolute right-0 top-full z-50 mt-1 w-64 ${MENU}`}>
          {items.map(({ a, label, Icon }) => (
            <button key={a} role="menuitem" type="button" disabled={!menu.on[a]} onClick={() => pick(a)}
              className={`${MENU_ITEM} disabled:cursor-not-allowed disabled:opacity-45 ${a === 'ban' && sure ? '!bg-[#FF3B1F] !text-black' : ''} ${TAP}`}>
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> {label}
            </button>
          ))}
          {menu.reason && <p className="px-3 pb-1 pt-2 text-[12px] leading-snug text-[#4A4E55]">{menu.reason}</p>}
          {menu.allow && (
            <button type="button" role="menuitem" onClick={() => { close(); onAllow(menu.allow!); }} className={`${MENU_ITEM} font-medium ${FOCUS}`} data-testid="streamchat-allow-mod">
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" /> Allow moderation
            </button>
          )}
        </div>
      )}
    </div>
  );
}
