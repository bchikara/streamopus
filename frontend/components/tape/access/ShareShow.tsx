'use client';

import { useState } from 'react';
import { Loader2, UserPlus, X } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { useApiData } from '@/lib/net/useApiData';
import { loadGuests, ROLE_WORDS, shareShow, unshare, type GuestRole } from '@/lib/access/api';
import { BTN_PRIMARY_SM, BTN_SECONDARY, INPUT } from '../ui';
import { LoadFailed } from '../states/LoadFailed';

/**
 * Share one show with a guest (Google Drive's and Figma's share dialog: an
 * address, a role picker beside it, the people who have access listed under
 * it with their role and a remove button; Descript's project guests). Guests
 * see only this show, never the rest of the workspace. Only roles the server
 * allows are offered (editor guests use a seat: owners and admins add them).
 * Saves in place; the result shows on the list, no toast.
 */

const SMALL = `${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`;

function GuestForm({ projectId, can, onAdded }: { projectId: string; can: { commenter: boolean; editor: boolean }; onAdded: () => void }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<GuestRole>('commenter');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const send = async () => {
    setBusy(true); setProblem('');
    const r = await shareShow(projectId, { email: email.trim(), role });
    setBusy(false);
    if (!r.ok) { setProblem(r.message); return; }
    setEmail('');
    onAdded();
  };
  return (
    <form className="space-y-2" aria-label="Share with someone" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <div className="flex flex-wrap gap-2">
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" aria-label="Email address" className={`${INPUT} min-w-0 flex-1`} data-testid="share-email" />
        <select value={role} onChange={(e) => setRole(e.target.value as GuestRole)} aria-label="What they can do" className={`${INPUT} !w-auto`} data-testid="share-role">
          {(['commenter', 'editor'] as const).filter((r) => can[r]).map((r) => <option key={r} value={r}>{ROLE_WORDS[r].label}</option>)}
        </select>
        <button type="submit" disabled={busy || !email.trim()} className={BTN_PRIMARY_SM} data-testid="share-send">{busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <UserPlus size={14} aria-hidden />} Share</button>
      </div>
      <p className="text-[13px] text-[#6B6F76]">{ROLE_WORDS[role].hint} They see only this show, not the rest of your workspace, and cannot use AI features.</p>
      {problem && <p role="status" className="text-[13px] text-black" data-testid="share-problem">{problem}</p>}
    </form>
  );
}

export function ShareShowDialog({ projectId, name, open, onClose }: { projectId: string; name: string; open: boolean; onClose: () => void }) {
  const q = useApiData(`guests:${projectId}`, () => loadGuests(projectId));
  const [problem, setProblem] = useState('');
  const remove = async (id: string) => {
    setProblem('');
    const r = await unshare(projectId, id);
    if (!r.ok) setProblem(r.message);
    q.retry();
  };
  const list = q.data;
  return (
    <Modal open={open} onClose={onClose} title={`Share ${name}`} description="Invite someone to this one show without adding them to your workspace.">
      {!list ? (q.error ? <LoadFailed compact error={q.error} what="who has access" onRetry={q.retry} /> : <div className="h-24 animate-pulse rounded-[12px] bg-[#F6F7F8]" aria-busy="true" aria-label="Loading who has access" />) : (
        <div className="space-y-4" data-testid="share-dialog">
          {(list.can.commenter || list.can.editor) ? <GuestForm projectId={projectId} can={list.can} onAdded={q.retry} /> : <p className="text-[14px] text-[#4A4E55]">Viewers cannot share shows. Ask an editor or admin.</p>}
          <section aria-label="Guests on this show">
            <h3 className="text-[13px] font-semibold">Guests</h3>
            {list.guests.length === 0 ? <p className="mt-1 text-[14px] text-[#6B6F76]">Nobody outside the workspace yet. Your workspace members can open it already.</p> : (
              <ul className="mt-1 divide-y divide-[#E3E5E8] rounded-[14px] border border-[#E3E5E8] bg-white">
                {list.guests.map((g) => (
                  <li key={g.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[14px]" data-testid="share-guest">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{g.name || g.email}</span>
                      <span className="block text-[13px] text-[#6B6F76]">{ROLE_WORDS[g.role].label}{g.joined ? '' : ' · not opened yet'}{g.expiresAt ? ` · until ${new Date(g.expiresAt).toLocaleDateString()}` : ''}</span>
                    </span>
                    {list.can[g.role] && <button type="button" onClick={() => void remove(g.id)} className={SMALL} aria-label={`Remove ${g.name || g.email}`}><X size={13} aria-hidden /> Remove</button>}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {problem && <p role="status" className="text-[13px] text-black">{problem}</p>}
        </div>
      )}
    </Modal>
  );
}

/** The Share button on a show (Library, a show picked). */
export function ShareShowButton({ projectId, name }: { projectId: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={SMALL} data-testid="share-show"><UserPlus size={13} aria-hidden /> Share show</button>
      {open && <ShareShowDialog projectId={projectId} name={name} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}
