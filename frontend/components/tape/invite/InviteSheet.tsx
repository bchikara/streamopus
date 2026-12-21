'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Loader2, Mail, X } from 'lucide-react';
import { useSession, type Session } from '@/contexts/SessionContext';
import { API_BASE_URL } from '@/lib/api-config';
import { failureOfResponse } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { tapeFontVars } from '../fonts';
import { BTN_PRIMARY, BTN_SECONDARY, DIALOG, FOCUS, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../ui';
import { HowToConnect } from '../help/HowToConnect';
import { EntrySwitches } from './EntrySwitches';
import { clock, dayLabel, slotOf } from '../schedule/time';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { track } from '@/lib/analytics/track';

/**
 * Invite people to a session, from wherever you are (home, Bookings, the
 * studio). Built from what hosts ask for: an email with the link, the time
 * as a calendar event and what to have ready (Riverside's studio invite,
 * Calendly's confirmation), a ready-made message for text or DM because many
 * hosts send links there (StreamYard: paste it anywhere), and who has been
 * invited, with Resend and Remove (Calendly: a removed invitee gets a
 * cancellation). Reminders go out by themselves a day and an hour before;
 * a moved time updates the event already in their calendar (Zoom scheduling).
 */

type Role = 'guest' | 'producer';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Links = { guest: string; producer: string };

/** The session's two join links; loading, failure, Try again from lib/net/useApiData. */
function useLinks(sessionId: string) {
  return useApiData<Links>(`invite-links:${sessionId}`, async () => {
    const token = localStorage.getItem('token');
    const r = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/invite-links`, { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!r.ok) throw failureOfResponse(r);
    const d = (await r.json()) as Links;
    return { guest: `${window.location.origin}/join/${d.guest}`, producer: `${window.location.origin}/join/${d.producer}` };
  });
}

function CopyButton({ text, label, onCopied }: { text: string | null; label: string; onCopied?: () => void }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" disabled={!text} onClick={() => { if (text) void navigator.clipboard.writeText(text).then(() => { onCopied?.(); setDone(true); window.setTimeout(() => setDone(false), 2000); }); }} className={BTN_SECONDARY}>
      {done ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} <span aria-live="polite">{done ? 'Copied' : label}</span>
    </button>
  );
}

type Invitee = NonNullable<Session['invitees']>[number];

/**
 * Who was invited, with Resend and Remove (Calendly's "cancel for this
 * invitee"): removing someone who was emailed sends them a cancellation that
 * takes the event out of their calendar.
 */
function InvitedList({ session, invited, busy, onResend, onChanged }: { session: Session; invited: Invitee[]; busy: boolean; onResend: (i: Invitee) => void; onChanged: () => Promise<void> }) {
  const [removing, setRemoving] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const remove = async (email: string) => {
    setRemoving(email); setFailed(null);
    const token = localStorage.getItem('token');
    try {
      const r = await fetch(`${API_BASE_URL}/api/sessions/${session.id}/invites/${encodeURIComponent(email)}`, { method: 'DELETE', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { message?: string }).message || 'Could not remove them.');
      await onChanged();
    } catch (e) { setFailed(e instanceof TypeError ? 'Can’t reach Cue right now. Try again in a moment.' : e instanceof Error ? e.message : 'Could not remove them.'); }
    finally { setRemoving(null); }
  };
  return (
    <section className="space-y-2">
      <p className="text-[15px] font-semibold">Invited</p>
      <ul className={LIST_CARD}>
        {invited.map((i) => (
          <li key={i.email} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[14px]">
            <span className="min-w-0">
              <span className="block truncate font-medium">{i.email}</span>
              <span className="text-[13px] text-[#4A4E55]">{i.role === 'producer' ? 'Producer' : 'Guest'} · {i.invitedAt ? `emailed ${new Date(i.invitedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : 'not emailed yet'}</span>
            </span>
            <span className="flex gap-2">
              <button type="button" onClick={() => onResend(i)} disabled={busy || removing !== null} className={BTN_SECONDARY}>{i.invitedAt ? 'Resend' : 'Send'}</button>
              <button type="button" onClick={() => void remove(i.email)} disabled={busy || removing !== null} aria-label={`Remove ${i.email}`} title={i.invitedAt ? 'Remove and send them a cancellation' : 'Remove'} className={BTN_SECONDARY}>
                {removing === i.email ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <X size={15} aria-hidden />} Remove
              </button>
            </span>
          </li>
        ))}
      </ul>
      {failed && <p role="alert" className="text-[14px] font-medium text-[#C42A14]">{failed}</p>}
    </section>
  );
}

/**
 * The invite controls themselves: used in the dialog, and on the studio stage
 * while nobody has joined. `onChanged` refreshes a session that is not in the
 * host's list (the studio's own copy).
 */
export function InviteBody({ session, onChanged }: { session: Session; onChanged?: () => Promise<void> }) {
  const { refetchSessions } = useSession();
  const changed = async () => { await refetchSessions(); if (onChanged) await onChanged(); };
  const linksQ = useLinks(session.id);
  const links = linksQ.data ?? null;
  const [role, setRole] = useState<Role>('guest');
  const [emails, setEmails] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<{ kind: 'idle' | 'sending' | 'done' | 'error'; text?: string }>({ kind: 'idle' });


  const slot = slotOf(session);
  const ahead = slot.end > Date.now();
  const when = ahead ? `${dayLabel(slot.start)}, ${clock(slot.start)}` : null;
  const link = links ? (role === 'producer' ? links.producer : links.guest) : null;
  const message = useMemo(() => link && [
    `You're invited to ${session.name}${when ? ` on ${when}` : ''}.`,
    `Join from your browser (no download, no account): ${link}`,
    'Before you join: wear headphones, use Chrome, Edge or Safari, and find a quiet room.',
  ].join('\n'), [link, session.name, when]);

  const add = (raw: string) => {
    const list = raw.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
    const bad = list.find((e) => !EMAIL.test(e));
    if (bad) { setState({ kind: 'error', text: `${bad} is not an email address.` }); return false; }
    setEmails((cur) => Array.from(new Set([...cur, ...list])));
    setDraft(''); setState({ kind: 'idle' });
    return true;
  };

  const send = async (list = emails, as = role) => {
    const all = draft.trim() ? (add(draft) ? Array.from(new Set([...list, ...draft.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean)])) : null) : list;
    if (!all || !all.length) { if (all) setState({ kind: 'error', text: 'Add an email address first.' }); return; }
    setState({ kind: 'sending' });
    const token = localStorage.getItem('token');
    try {
      const r = await fetch(`${API_BASE_URL}/api/sessions/${session.id}/invites`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ emails: all, role: as }) });
      const d = (await r.json()) as { sent?: string[]; failed?: string[]; message?: string };
      if (!r.ok && !d.sent?.length) throw new Error(d.message || 'Could not send the invites.');
      setEmails([]);
      setState({ kind: d.failed?.length ? 'error' : 'done', text: d.failed?.length ? `Sent to ${d.sent?.length ?? 0}. Could not reach ${d.failed.join(', ')}.` : `Invite sent to ${d.sent?.join(', ')}.` });
      await changed();
    } catch (e) { setState({ kind: 'error', text: e instanceof TypeError ? 'Can’t reach Cue right now. Try again in a moment.' : e instanceof Error ? e.message : 'Could not send the invites.' }); }
  };

  const invited = (session.invitees ?? []).filter((i) => i.role === 'guest' || i.role === 'producer');

  return (
    <div className="space-y-6">
        <div role="radiogroup" aria-label="Invite as" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true })} className={`${SEGMENTED} w-fit`}>
          <button type="button" role="radio" aria-checked={role === 'guest'} tabIndex={role === 'guest' ? 0 : -1} onClick={() => setRole('guest')} className={SEGMENT}>Guest</button>
          <button type="button" role="radio" aria-checked={role === 'producer'} tabIndex={role === 'producer' ? 0 : -1} onClick={() => setRole('producer')} className={SEGMENT}>Producer</button>
        </div>
        <p className="-mt-3 text-[14px] text-[#4A4E55]">{role === 'guest' ? 'Guests are on camera and recorded.' : 'Producers help run the show and are not recorded.'}</p>

        <section className="space-y-2">
          <label htmlFor="inv-emails" className="text-[15px] font-semibold">Email them</label>
          {emails.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="To">
              {emails.map((e) => <li key={e} className="flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white py-1 pl-3 pr-1 text-[14px]">{e}<button type="button" aria-label={`Remove ${e}`} onClick={() => setEmails((c) => c.filter((x) => x !== e))} className={`grid h-6 w-6 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={13} aria-hidden /></button></li>)}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <input id="inv-emails" type="email" value={draft} aria-invalid={state.kind === 'error' || undefined} aria-describedby={state.text ? 'inv-hint inv-state' : 'inv-hint'} placeholder="sam@example.com, alex@example.com" onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ',') && draft.trim()) { e.preventDefault(); add(draft); } }} className={`${INPUT} min-w-[220px] flex-1`} />
            <button type="button" onClick={() => void send()} disabled={state.kind === 'sending'} className={BTN_PRIMARY}>
              {state.kind === 'sending' ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Mail size={16} aria-hidden />} Send invite
            </button>
          </div>
          <p id="inv-hint" className="text-[13px] text-[#4A4E55]">They get the link{ahead ? ', a calendar invite' : ''} and what to have ready. {ahead ? 'Reminders go out a day and an hour before.' : ''}</p>
          {state.text && <p id="inv-state" role={state.kind === 'error' ? 'alert' : 'status'} className={`text-[14px] font-medium ${state.kind === 'error' ? 'text-[#C42A14]' : ''}`}>{state.kind === 'done' && <Check size={14} className="mr-1 inline" aria-hidden />}{state.text}</p>}
        </section>

        <section className="space-y-2">
          <p className="text-[15px] font-semibold">Or send it yourself</p>
          <p className="text-[13px] text-[#4A4E55]">For a text, WhatsApp or a DM: a ready message with the {role} link, or just the link. <HowToConnect guide="join-phone" label="Joining from a phone" /></p>
          <div className="flex flex-wrap gap-2">
            <CopyButton text={message} label="Copy invite message" onCopied={() => track('invite_link_copied', { role })} />
            <CopyButton text={link} label={`Copy ${role} link`} onCopied={() => track('invite_link_copied', { role })} />
          </div>
          {!links && linksQ.error && <LoadFailed error={linksQ.error} what="the invite links" onRetry={linksQ.retry} compact />}
        </section>

        <EntrySwitches sessionId={session.id} />

        {invited.length > 0 && <InvitedList session={session} invited={invited} busy={state.kind === 'sending'} onResend={(i) => void send([i.email], i.role as Role)} onChanged={changed} />}
    </div>
  );
}

/** `extra` adds a section under the panel (the studio's link reset). */
export function InviteSheet({ session, onClose, onChanged, extra }: { session: Session; onClose: () => void; onChanged?: () => Promise<void>; extra?: ReactNode }) {
  // Escape closes, Tab stays inside, focus returns to the Invite button (lib/a11y/useFocusScope).
  const panel = useFocusScope(true, onClose);
  const slot = slotOf(session);
  const when = slot.end > Date.now() ? `${dayLabel(slot.start)}, ${clock(slot.start)}` : null;
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className={`${tapeFontVars} fixed inset-0 z-[90] grid place-items-center bg-black/30 p-4 max-sm:p-3 font-tape text-black antialiased`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={`Invite people to ${session.name}`} className={`flex max-h-[90dvh] w-full max-w-[560px] flex-col ${DIALOG}`}>
        <div className="flex items-start justify-between gap-3 px-6 pb-2 pt-5">
          <div className="min-w-0">
            <h2 className="font-tape-display text-[28px] font-medium leading-tight">Invite people</h2>
            <p className="mt-1 truncate text-[15px] text-[#4A4E55]">{session.name}{when ? ` · ${when}` : ''}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 shrink-0 max-sm:h-11 max-sm:w-11 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={18} aria-hidden /></button>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 pb-6 pt-3">
          <InviteBody session={session} onChanged={onChanged} />
          {extra}
        </div>
      </div>
    </div>,
    document.body,
  );
}
