import { api } from '@/lib/api';
import { failureOf, getData } from '@/lib/net/loadError';

/**
 * REST for the What's new panel (backend controllers/prefsController.ts):
 * the person's view (`/api/whats-new`) and the staff side
 * (`/api/admin/whats-new`, staff only, every add and removal audited).
 * Entries are plain text and are always drawn as text, never as HTML.
 */

export interface WhatsNewEntry { id: string; title: string; body: string; link: string | null; publishedAt: string }
export interface WhatsNewView { entries: WhatsNewEntry[]; unread: number; seenAt: string | null }

const pickView = (b: Record<string, unknown>): WhatsNewView | null => (Array.isArray(b.entries) ? { entries: b.entries as WhatsNewEntry[], unread: Number(b.unread ?? 0), seenAt: (b.seenAt as string | null) ?? null } : null);

export const loadWhatsNew = (): Promise<WhatsNewView> => getData('/api/whats-new', pickView);

async function send(path: string): Promise<WhatsNewView | null> {
  const r = await api.post<unknown>(path, {});
  if (r.success === false) return null;
  return pickView(r as unknown as Record<string, unknown>);
}

/** The panel was opened: everything so far is read. */
export const markWhatsNewSeen = (): Promise<WhatsNewView | null> => send('/api/whats-new/seen');
export const dismissWhatsNew = (id: string): Promise<WhatsNewView | null> => send(`/api/whats-new/${encodeURIComponent(id)}/dismiss`);

/** True for a link inside Cue (open in place); anything else is an https address (new tab). */
export const isInternalLink = (link: string): boolean => link.startsWith('/') && !link.startsWith('//');

export type StaffEntry = WhatsNewEntry & { createdBy: string };
export const loadStaffWhatsNew = (): Promise<StaffEntry[]> => getData('/api/admin/whats-new', (b) => (Array.isArray(b.entries) ? (b.entries as StaffEntry[]) : null));

export async function addWhatsNew(input: { title: string; body: string; link: string }): Promise<{ ok: true } | { ok: false; message: string }> {
  const r = await api.post<unknown>('/api/admin/whats-new', { title: input.title, body: input.body, link: input.link.trim() || null });
  return r.success === false ? { ok: false, message: failureOf(r).message || 'That entry was not posted.' } : { ok: true };
}

export async function removeWhatsNew(id: string): Promise<boolean> {
  const r = await api.delete<unknown>(`/api/admin/whats-new/${encodeURIComponent(id)}`);
  return r.success !== false;
}
