'use client';

import { useEffect, useRef, useState } from 'react';
import { Link2, MoreHorizontal, UserRound, Headphones } from 'lucide-react';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { FOCUS, MENU, MENU_ITEM } from '@/components/tape/ui';
import { roleMenuItems, type CrewRole, type ProducerSeats, type RoleMenuAction } from '@/lib/studio/roleMenu';

/**
 * The host's per-person menu in the People panel: "Make producer" / "Make
 * guest" (Zoom's "Make co-host" and Descript's Control Room role change on the
 * participant row). Never while recording; a producer needs a real Cue
 * account, otherwise the menu offers the producer link to send them.
 * Server rules: backend services/roleChange.ts.
 */

interface RoleMenuProps {
  sessionId: string;
  userId: string;
  name: string;
  role: CrewRole;
  recording: boolean;
}

interface RolesInfo { realAccount: boolean | null; seats: ProducerSeats | null }

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function loadRoles(sessionId: string, userId: string): Promise<RolesInfo> {
  const r = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/roles`, { credentials: 'include', headers: authHeaders() });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = (await r.json()) as { people?: Array<{ userId: string; realAccount: boolean }>; producers?: ProducerSeats };
  const me = d.people?.find((p) => p.userId === userId);
  return { realAccount: me ? me.realAccount : null, seats: d.producers ?? null };
}

async function postRole(sessionId: string, userId: string, role: CrewRole): Promise<string | null> {
  const r = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/roles`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ userId, role }),
  });
  if (r.ok) return null;
  const d = (await r.json().catch(() => ({}))) as { message?: string };
  return d.message ?? 'Could not change the role. Try again.';
}

async function copyProducerLink(sessionId: string): Promise<string> {
  const r = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/invite-links`, { credentials: 'include', headers: authHeaders() });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = (await r.json()) as { producer: string };
  await navigator.clipboard.writeText(`${window.location.origin}/join/${d.producer}`);
  return 'Producer link copied. They sign in with it to become a producer.';
}

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [open, close]);
  return ref;
}

export function RoleMenu({ sessionId, userId, name, role, recording }: RoleMenuProps) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<RolesInfo>({ realAccount: null, seats: null });
  const [line, setLine] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));

  useEffect(() => {
    if (!open || role === 'producer') return;
    let live = true;
    loadRoles(sessionId, userId)
      .then((i) => { if (live) setInfo(i); })
      .catch((e: unknown) => { logger.error('Roles load failed', e); if (live) setLine('Could not check their account. Try again.'); });
    return () => { live = false; };
  }, [open, role, sessionId, userId]);

  const act = async (action: RoleMenuAction) => {
    setBusy(true);
    setLine(null);
    try {
      if (action === 'copy-producer-link') { setLine(await copyProducerLink(sessionId)); return; }
      const refused = await postRole(sessionId, userId, action);
      if (refused) setLine(refused); else setOpen(false);
    } catch (e) {
      logger.error('Role menu action failed', e);
      setLine('Could not do that. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const items = roleMenuItems({ role, recording, realAccount: info.realAccount, seats: info.seats });
  return (
    <div ref={ref} className="relative shrink-0">
      <button type="button" aria-label={`Role for ${name}`} aria-haspopup="menu" aria-expanded={open} data-testid="role-menu"
        onClick={() => { setLine(null); setOpen((v) => !v); }}
        className={`grid h-7 w-7 place-items-center rounded-full hover:bg-[#F6F7F8] max-sm:h-11 max-sm:w-11 ${FOCUS}`}>
        <MoreHorizontal size={16} />
      </button>
      {open && (
        <div role="menu" aria-label={`Role for ${name}`} className={`absolute right-0 top-full z-50 mt-1 w-60 ${MENU}`}>
          {items.map((it) => (
            <button key={it.action} role="menuitem" type="button" disabled={it.disabled || busy} onClick={() => void act(it.action)}
              className={`${MENU_ITEM} flex-wrap disabled:cursor-not-allowed disabled:opacity-60`}>
              {it.action === 'producer' ? <Headphones size={16} /> : it.action === 'guest' ? <UserRound size={16} /> : <Link2 size={16} />}
              <span className="font-medium">{it.label}</span>
              {it.hint && <span className="basis-full pl-[26px] text-[12px] text-[#4A4E55]">{it.hint}</span>}
            </button>
          ))}
          {line && <p role="status" className="px-3 pb-1.5 pt-1 text-[12px] text-[#4A4E55]">{line}</p>}
        </div>
      )}
    </div>
  );
}
