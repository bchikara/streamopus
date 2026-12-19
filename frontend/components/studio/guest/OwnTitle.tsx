'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { api, type ApiResponse } from '@/lib/api';
import { logger } from '@/lib/logger';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY_SM, BTN_SECONDARY, INPUT } from '@/components/tape/ui';

type WithTitle = ApiResponse & { yourTitle?: string };

/**
 * A guest's own title under their name on screen ("Founder, Acme"), optional
 * (studio leftovers #1). StreamYard and Riverside ask for a display name and
 * a headline on the pre-join screen; Zoom lets you rename yourself from your
 * own menu later. Cue does both: a second field under the name in the green
 * room, and "Your title on screen" in the guest's More menu. It goes through
 * the Show panel's `title` action, which lets a guest set only their own
 * (backend controllers/showController.ts); the host and producers see it in
 * the person banners and can still change it.
 */

/** Same cap as the server's (backend utils/showState.ts SHOW_LIMITS.personTitle). */
export const TITLE_MAX = 60;

/** The caller's own title for this session, read once, and a save that says whether it reached the server. */
export function useOwnTitle(sessionId: string, userId: string | undefined, enabled = true) {
  const [title, setTitle] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || !sessionId) return;
    let alive = true;
    void api.get(`/api/sessions/${sessionId}/show`).then((res) => {
      const r = res as WithTitle;
      if (alive) setTitle(r.success && typeof r.yourTitle === 'string' ? r.yourTitle : '');
    });
    return () => { alive = false; };
  }, [sessionId, enabled]);
  const save = useCallback(async (next: string): Promise<string | null> => {
    if (!userId) return 'Sign in again to set your title.';
    const r = (await api.post(`/api/sessions/${sessionId}/show`, { type: 'title', userId, title: next.trim().slice(0, TITLE_MAX) })) as WithTitle;
    if (!r.success) {
      logger.warn('[own-title] not saved', { status: r.status, message: r.message });
      return r.status === 0 ? 'Cannot reach Cue. Check your connection.' : r.message || 'Your title was not saved.';
    }
    setTitle(typeof r.yourTitle === 'string' ? r.yourTitle : next.trim());
    return null;
  }, [sessionId, userId]);
  return { title, save };
}

/** The green room's optional field, under the name. */
export function OwnTitleField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="mt-2 block">
      <span className="mb-1 block text-[13px] font-medium text-[#4A4E55]">Your title on screen <span className="font-normal">(optional)</span></span>
      <input type="text" value={value} maxLength={TITLE_MAX} onChange={(e) => onChange(e.target.value)} placeholder="Founder, Acme" data-testid="own-title"
        className="h-11 w-full rounded-[14px] border-[1.5px] border-black bg-white px-4 text-base outline-none placeholder:text-[#6B6F76] focus:shadow-[0_0_0_3px_#C7F000]" />
    </label>
  );
}

/** The studio's way to change it (the guest's More menu). Saved on Save; the line says when it is on. */
export function OwnTitleDialog({ open, onClose, sessionId, userId, notify }: { open: boolean; onClose: () => void; sessionId: string; userId: string | undefined; notify: (m: string) => void }) {
  const own = useOwnTitle(sessionId, userId, open);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open && own.title !== null) setDraft(own.title); }, [open, own.title]);
  useEffect(() => { if (!open) setError(null); }, [open]);
  const submit = async () => {
    setSaving(true);
    const failed = await own.save(draft);
    setSaving(false);
    if (failed) { setError(failed); return; }
    notify(draft.trim() ? 'Your title is saved. It shows under your name on screen.' : 'Your title is cleared.');
    onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title="Your title on screen" description="Shown under your name when the host puts your name on screen. Leave it empty for none." maxWidth="max-w-md">
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3" data-testid="own-title-dialog">
        <input aria-label="Your title on screen" value={draft} maxLength={TITLE_MAX} disabled={own.title === null} onChange={(e) => setDraft(e.target.value)} placeholder="Founder, Acme" className={INPUT} autoFocus />
        {error && <p role="alert" className="text-[13px] text-[#C42A14]">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button>
          <button type="submit" disabled={saving || own.title === null} className={BTN_PRIMARY_SM}><Check className="h-4 w-4" aria-hidden /> {saving ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}
