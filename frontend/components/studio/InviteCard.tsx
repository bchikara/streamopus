'use client';
import { useState } from 'react';
import { Check, Copy, Loader2, Mail, UserPlus, X } from 'lucide-react';
import { InviteLinks } from '@/components/studio/InviteLinks';
import { InviteSheet } from '@/components/tape/invite/InviteSheet';
import { StudioLinksSection, useStudioInviteSession } from '@/components/studio/modals/InvitePeopleModal';
import { useSession } from '@/contexts/SessionContext';
import { API_BASE_URL } from '@/lib/api-config';

interface InviteCardProps {
  sessionId: string;
  onClose: () => void;
}

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const SECONDARY = `inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-4 py-2 text-[14px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`;

/**
 * The empty seat next to you while nobody has joined (Meet's "Your meeting's
 * ready": one short card with the link and "add others", not a form). One
 * email box, the link and a ready message; producers, roles and who is
 * invited are under "More options" (the full invite panel).
 */
export function InviteCard({ sessionId, onClose }: InviteCardProps) {
  const { sessions, refetchSessions } = useSession();
  const session = sessions.find((s) => s.id === sessionId);
  const [email, setEmail] = useState('');
  const [state, setState] = useState<{ kind: 'idle' | 'sending' | 'sent' | 'error'; text?: string }>({ kind: 'idle' });
  const [copied, setCopied] = useState<'link' | 'message' | null>(null);
  const [more, setMore] = useState(false);
  const sheet = useStudioInviteSession(sessionId, more);
  const link = session?.shareToken && typeof window !== 'undefined' ? `${window.location.origin}/join/${session.shareToken}` : null;

  const copy = (what: 'link' | 'message') => {
    if (!link || !session) return;
    const text = what === 'link' ? link : `You're invited to ${session.name}.\nJoin from your browser (no download, no account): ${link}\nBefore you join: wear headphones and find a quiet room.`;
    void navigator.clipboard.writeText(text).then(() => { setCopied(what); window.setTimeout(() => setCopied(null), 2000); });
  };
  const send = async (e: { preventDefault: () => void }) => {
    e.preventDefault();
    const to = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { setState({ kind: 'error', text: 'Enter an email address.' }); return; }
    setState({ kind: 'sending' });
    const token = localStorage.getItem('token');
    try {
      const r = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/invites`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ emails: [to], role: 'guest' }) });
      if (!r.ok) throw new Error(((await r.json()) as { message?: string }).message || 'Could not send it.');
      setEmail(''); setState({ kind: 'sent', text: `Invite sent to ${to}.` }); void refetchSessions();
    } catch (err) { setState({ kind: 'error', text: err instanceof Error ? err.message : 'Could not send it.' }); }
  };

  return (
    <div className="relative flex h-full w-full scroll-py-3 overflow-y-auto rounded-[28px] bg-[#F6F7F8] p-6 text-black">
      {/* scroll-py-3: a control focused by Tab scrolls in with room for its 4 px ring, not flush against the edge. */}
      <button type="button" onClick={onClose} aria-label="Hide" title="Hide until someone joins" className={`absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full text-[#4A4E55] hover:bg-black/5 hover:text-black ${FOCUS}`}>
        <X size={16} />
      </button>
      {/* m-auto rather than flex centering: when the tile is short the card scrolls instead of losing its top. */}
      <div className="m-auto w-full max-w-[420px] py-2">
        <span className="grid h-12 w-12 place-items-center rounded-full border-2 border-black bg-[#C7F000]"><UserPlus size={20} /></span>
        <h2 className="mt-4 font-tape-display text-[26px] font-medium leading-tight">Invite people</h2>
        <p className="mt-1 text-[15px] text-[#4A4E55]">They join from the browser and wait backstage until you bring them on.</p>
        {session ? (
          <>
            <form onSubmit={send} className="mt-5 flex gap-2">
              <input type="email" value={email} onChange={(e) => { setEmail(e.target.value); setState({ kind: 'idle' }); }} placeholder="Guest's email" aria-label="Guest's email"
                className="min-w-0 flex-1 rounded-full border-[1.5px] border-black bg-white px-4 py-2.5 text-[15px] outline-none placeholder:text-[#9AA0A8] focus-visible:shadow-[0_0_0_3px_#C7F000]" />
              <button type="submit" disabled={state.kind === 'sending'} className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 border-black bg-[#C7F000] px-4 py-2.5 text-[14px] font-semibold shadow-[0_3px_0_0_#000] active:translate-y-[2px] active:shadow-[0_1px_0_0_#000] disabled:opacity-60 ${FOCUS}`}>
                {state.kind === 'sending' ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />} Send invite
              </button>
            </form>
            {state.text && <p role={state.kind === 'error' ? 'alert' : 'status'} className={`mt-2 text-[14px] ${state.kind === 'error' ? 'text-[#C42A14]' : 'font-medium'}`}>{state.text}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => copy('link')} disabled={!link} className={SECONDARY}>{copied === 'link' ? <Check size={15} /> : <Copy size={15} />} {copied === 'link' ? 'Copied' : 'Copy link'}</button>
              <button type="button" onClick={() => copy('message')} disabled={!link} className={SECONDARY}>{copied === 'message' ? <Check size={15} /> : <Copy size={15} />} {copied === 'message' ? 'Copied' : 'Copy message'}</button>
              <button type="button" onClick={() => setMore(true)} className={`rounded px-1 text-[14px] font-medium underline underline-offset-4 ${FOCUS}`}>More options</button>
            </div>
          </>
        ) : (
          <div className="mt-5 space-y-3">
            <InviteLinks sessionId={sessionId} compact />
            <button type="button" onClick={() => setMore(true)} className={`rounded px-1 text-[14px] font-medium underline underline-offset-4 ${FOCUS}`}>Email an invite</button>
          </div>
        )}
      </div>
      {more && sheet.session && <InviteSheet session={sheet.session} onClose={() => setMore(false)} onChanged={sheet.reload} extra={<StudioLinksSection sessionId={sessionId} />} />}
    </div>
  );
}
