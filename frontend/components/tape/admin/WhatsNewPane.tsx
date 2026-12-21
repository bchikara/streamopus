'use client';

import { useState } from 'react';
import { useApiData } from '@/lib/net/useApiData';
import { addWhatsNew, loadStaffWhatsNew, removeWhatsNew } from '@/lib/whatsNew/whatsNewApi';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { BTN_PRIMARY, BTN_SECONDARY, CHIP, INPUT } from '../ui';

/**
 * Admin > What's new: staff write the short notes people see behind the
 * app bar's gift button (components/tape/app/WhatsNew.tsx). Plain text and
 * one optional link (a Cue path like /dashboard/settings?s=shortcuts, or an
 * https address); the server refuses anything else. Posting and removing
 * are written to the audit log first. A live preview shows the entry as
 * people will see it, so nothing surprising goes out (Linear's changelog
 * editor shows the same).
 */

const LIMITS = { title: 80, body: 400 };

export function WhatsNewPane() {
  const q = useApiData('admin-whats-new', loadStaffWhatsNew);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const post = async () => {
    setBusy(true); setProblem('');
    const r = await addWhatsNew({ title, body, link });
    setBusy(false);
    if (!r.ok) { setProblem(r.message); return; }
    setTitle(''); setBody(''); setLink(''); q.retry();
  };
  const remove = async (id: string) => { if (await removeWhatsNew(id)) q.retry(); else setProblem('That entry was not removed. Try again.'); };
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <form data-testid="whats-new-form" onSubmit={(e) => { e.preventDefault(); void post(); }} className="space-y-3 rounded-[16px] border-[1.5px] border-black bg-white p-4">
        <h2 className="text-[16px] font-semibold">New entry</h2>
        <label className="block text-[14px] font-medium">Title <span className="font-normal text-[#6B6F76]">({title.length}/{LIMITS.title})</span>
          <input data-testid="whats-new-title" value={title} maxLength={LIMITS.title} onChange={(e) => setTitle(e.target.value)} className={`mt-1 ${INPUT}`} required />
        </label>
        <label className="block text-[14px] font-medium">What changed, in plain words <span className="font-normal text-[#6B6F76]">({body.length}/{LIMITS.body})</span>
          <textarea data-testid="whats-new-body" value={body} maxLength={LIMITS.body} rows={4} onChange={(e) => setBody(e.target.value)} className={`mt-1 ${INPUT}`} required />
        </label>
        <label className="block text-[14px] font-medium">Link <span className="font-normal text-[#6B6F76]">(optional: a Cue path starting with /, or https)</span>
          <input data-testid="whats-new-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="/dashboard/settings?s=shortcuts" className={`mt-1 ${INPUT}`} />
        </label>
        {(title || body) && (
          <div aria-label="Preview" className="rounded-[12px] bg-[#F6F7F8] p-3">
            <p className="text-[12px] text-[#6B6F76]">Preview</p>
            <p className="text-[14px] font-semibold">{title}</p>
            <p className="whitespace-pre-line text-[13px] text-[#4A4E55]">{body}</p>
          </div>
        )}
        {problem && <p role="alert" className="text-[13px] text-[#7A1A0B]">{problem}</p>}
        <div className="flex items-center gap-3">
          <button type="submit" data-testid="whats-new-post" disabled={busy || !title.trim() || !body.trim()} className={BTN_PRIMARY}>{busy ? 'Posting…' : 'Post to everyone'}</button>
          <span className={CHIP}>Logged in the audit log</span>
        </div>
      </form>
      <div>
        <h2 className="mb-2 text-[16px] font-semibold">Showing now</h2>
        {q.error && !q.data ? <LoadFailed error={q.error} what="the entries" onRetry={q.retry} compact />
          : !q.data ? <RowsSkeleton label="Loading entries" />
            : !q.data.length ? <p className="text-[14px] text-[#6B6F76]">No entries yet.</p>
              : (
                <ul className="tape-list divide-y divide-[#E3E5E8] rounded-[16px] border border-[#E3E5E8] bg-white">
                  {q.data.map((e) => (
                    <li key={e.id} data-testid="staff-whats-new-row" className="flex items-start justify-between gap-3 p-3">
                      <div className="min-w-0">
                        <p className="text-[12px] text-[#6B6F76]">{new Date(e.publishedAt).toLocaleString()}</p>
                        <p className="text-[14px] font-semibold">{e.title}</p>
                        <p className="whitespace-pre-line text-[13px] text-[#4A4E55]">{e.body}</p>
                        {e.link && <p className="truncate text-[12px] text-[#6B6F76]">{e.link}</p>}
                      </div>
                      <button type="button" onClick={() => void remove(e.id)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}>Remove</button>
                    </li>
                  ))}
                </ul>
              )}
      </div>
    </div>
  );
}
