'use client';

import { useEffect, useState } from 'react';
import { BTN_SECONDARY, INPUT } from '../ui';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

/**
 * "Email me replies" on a review link (Frame.io's and Vimeo's guest email
 * field): optional, below the comment box, one address, a plain line about
 * what it is for, and Stop. Only for reviewers without an account (members
 * already get notifications). The browser key identifies the reviewer, the
 * same way their comments do. Double opt-in (security review 2026-12-21):
 * the address gets a confirmation link first; until it is pressed the line
 * says so, and no reply email goes out.
 */

type State = { email: string | null; confirmed: boolean } | null;
const SMALL = `${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`;

async function call(method: 'GET' | 'PUT' | 'DELETE', token: string, key: string, body?: unknown): Promise<{ ok: boolean; email?: string | null; confirmed?: boolean; message?: string }> {
  try {
    const r = await fetch(`${API_BASE_URL}/api/access/review-email/${encodeURIComponent(token)}`, {
      method, credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Reviewer-Key': key }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const j = (await r.json().catch(() => ({}))) as { email?: string | null; confirmed?: boolean; message?: string };
    return { ok: r.ok, ...j };
  } catch (error) {
    logger.warn('Reply email call failed', error);
    return { ok: false, message: 'Cue could not be reached. Try again.' };
  }
}

export function ReplyEmailOptIn({ token, reviewerKey }: { token: string; reviewerKey: string | null }) {
  const [state, setState] = useState<State>(null);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!reviewerKey) return;
    void call('GET', token, reviewerKey).then((r) => { if (r.ok) setState({ email: r.email ?? null, confirmed: r.confirmed === true }); });
  }, [token, reviewerKey]);
  if (!reviewerKey || !state) return null;
  const save = async () => {
    const r = await call('PUT', token, reviewerKey, { email: email.trim() });
    if (!r.ok) { setNote(r.message ?? 'That did not work.'); return; }
    setState({ email: r.email ?? null, confirmed: false }); setOpen(false); setNote('');
  };
  const stop = async () => {
    const r = await call('DELETE', token, reviewerKey);
    if (r.ok) setState({ email: null, confirmed: false });
  };
  return (
    <div className="text-[13px] text-[#4A4E55]" data-testid="reply-email">
      {state.email && !state.confirmed ? (
        <p>Check {state.email} and press the confirm link to get replies. <button type="button" onClick={() => void stop()} className="font-semibold text-black underline">Cancel</button></p>
      ) : state.email ? (
        <p>Replies to your comments go to {state.email}. <button type="button" onClick={() => void stop()} className="font-semibold text-black underline">Stop</button></p>
      ) : open ? (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" aria-label="Your email for replies" className={`${INPUT} min-w-0 flex-1 !py-1.5 !text-[14px]`} data-testid="reply-email-input" />
          <button type="submit" className={SMALL} data-testid="reply-email-save">Save</button>
          <p className="w-full">Only used to tell you about replies here. Deleted when the link stops working or you press Stop.</p>
        </form>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="font-semibold text-black underline" data-testid="reply-email-open">Email me when someone replies</button>
      )}
      {note && <p role="status" className="mt-1 text-black">{note}</p>}
    </div>
  );
}
