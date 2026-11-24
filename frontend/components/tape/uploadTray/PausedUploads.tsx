'use client';

import { useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { logger } from '@/lib/logger';
import type { PausedUpload } from '@/lib/upload/multipartApi';
import { uploadQueue } from '@/lib/upload/uploadQueue';
import { MEDIA_ACCEPT, sizeText } from '@/lib/upload/addFiles';
import { BTN_PRIMARY_SM, FOCUS } from '../ui';

/**
 * Uploads stopped on an earlier visit (tab closed, browser crashed): "2 uploads
 * paused — Resume". A page cannot reopen a file by itself, so Resume asks for
 * the same files again (Dropbox and Frame.io do the same after a reload); each
 * one that is the same file continues from the parts already in. Discard drops
 * it on the server. Kept for 7 days after its last part.
 */

const daysLeft = (iso: string): number => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));

export function PausedUploads({ paused }: { paused: PausedUpload[] }) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const picked = async (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    setBusy(true);
    try {
      const r = await uploadQueue.resumePicked(files);
      const changed = r.unmatched.filter((u) => u.reason === 'changed').map((u) => u.name);
      const none = r.unmatched.filter((u) => u.reason === 'none').map((u) => u.name);
      setNote([
        changed.length ? `${changed.join(', ')} changed since, so it cannot continue. Add it again from the start.` : '',
        none.length ? `${none.join(', ')} ${none.length === 1 ? 'is not one' : 'are not ones'} of the paused uploads.` : '',
      ].filter(Boolean).join(' '));
    } catch (e) {
      logger.warn('Resuming picked files failed', e);
      setNote('Could not read those files. Choose them again.');
    } finally { setBusy(false); }
  };

  const discard = async (id: string) => {
    try { await uploadQueue.discard(id); } catch (e) { logger.warn('Discard failed', e); setNote('Could not discard it. Try again.'); }
  };

  if (!paused.length && !note) return null;
  return (
    <div className="border-t border-[#E3E5E8] px-4 py-3" data-testid="paused-uploads">
      {paused.length > 0 && (
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={`min-w-0 flex-1 truncate rounded-md text-left text-[14px] font-medium ${FOCUS}`}>
            {paused.length} {paused.length === 1 ? 'upload' : 'uploads'} paused
          </button>
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className={BTN_PRIMARY_SM}>{busy && <Loader2 size={14} className="animate-spin" />} Resume</button>
          <input ref={input} type="file" accept={MEDIA_ACCEPT} multiple hidden data-testid="resume-file-input" onChange={(e) => { void picked(e.target.files); e.target.value = ''; }} />
        </div>
      )}
      {paused.length > 0 && <p className="mt-1 text-[12px] text-[#6B6F76]">Choose the same {paused.length === 1 ? 'file' : 'files'} again to carry on where {paused.length === 1 ? 'it' : 'they'} stopped.</p>}
      {open && (
        <ul className="mt-2 space-y-1.5" aria-label="Paused uploads">
          {paused.map((p) => (
            <li key={p.uploadId} className="flex items-center gap-2 rounded-[12px] bg-[#F6F7F8] px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium" title={p.fileName}>{p.fileName}</p>
                <p className="truncate text-[12px] text-[#6B6F76]">{sizeText(p.uploadedBytes)} of {sizeText(p.fileSize)}{p.projectName ? ` · ${p.projectName}` : ''} · kept {daysLeft(p.expiresAt)} more {daysLeft(p.expiresAt) === 1 ? 'day' : 'days'}</p>
              </div>
              <button type="button" onClick={() => void discard(p.uploadId)} aria-label={`Discard ${p.fileName}`} className={`rounded-full px-2.5 py-1 text-[12px] font-medium hover:bg-white ${FOCUS}`}>Discard</button>
            </li>
          ))}
        </ul>
      )}
      {note && <p className="mt-2 text-[12px] text-[#4A4E55]" role="status">{note}</p>}
    </div>
  );
}
