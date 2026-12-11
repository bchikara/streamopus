import { api } from '@/lib/api';
import { logger } from '@/lib/logger';

/**
 * The person's keyboard shortcuts, kept on their account (REST
 * /api/prefs/shortcuts, backend models/UserPrefs.ts) so a rebind made on one
 * computer is there on the next (Descript and VS Code Settings Sync do the
 * same). One store for the page: the editor, the studio and Settings read
 * the same copy, so a change in Settings shows at once in every tooltip.
 *
 * Start-up: this browser's last copy is used at once (no flash of default
 * keys), then the account's copy replaces it. Saves go to the account a
 * moment after the last change (several quick rebinds are one request);
 * if a save fails the keys still work in this browser and `error` says so.
 * Keys kept in this browser before they moved to the account
 * (`cue-edit-keys:<user>` or `cue-edit-keys:guest`) are sent up once when the
 * account has none.
 */

export type ShortcutSetId = 'editor' | 'studio';
type Raw = Record<ShortcutSetId, unknown>;

interface State { userId: string | null; raw: Raw; loaded: boolean; error: string }

let state: State = { userId: null, raw: { editor: null, studio: null }, loaded: false, error: '' };
const listeners = new Set<() => void>();
const timers = new Map<ShortcutSetId, ReturnType<typeof setTimeout>>();
let loading: string | null = null;

const emit = (next: Partial<State>): void => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
const cacheKey = (userId: string): string => `cue-keys:${userId}`;

function readCache(userId: string): Raw {
  try {
    const raw = window.localStorage.getItem(cacheKey(userId));
    const parsed = raw ? (JSON.parse(raw) as Partial<Raw>) : {};
    // The editor kept them per account id, or under 'guest' when the page had no signed-in user yet.
    const legacy = window.localStorage.getItem(`cue-edit-keys:${userId}`) ?? window.localStorage.getItem('cue-edit-keys:guest');
    return { editor: parsed.editor ?? (legacy ? (JSON.parse(legacy) as unknown) : null), studio: parsed.studio ?? null };
  } catch { return { editor: null, studio: null }; }
}

function writeCache(userId: string, raw: Raw): void {
  try { window.localStorage.setItem(cacheKey(userId), JSON.stringify(raw)); } catch { /* private window: this visit only */ }
}

export const subscribeShortcuts = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const shortcutState = (): State => state;

/** Loads the person's keys once per sign-in (the cached copy first, then the account's). */
export function loadShortcuts(userId: string | undefined): void {
  if (!userId || (state.userId === userId && (state.loaded || loading === userId))) return;
  const cached = readCache(userId);
  emit({ userId, raw: cached, loaded: false, error: '' });
  loading = userId;
  void (async () => {
    const r = (await api.get('/api/prefs/shortcuts')) as { success?: boolean; shortcuts?: Partial<Raw> };
    if (state.userId !== userId) return;
    loading = null;
    if (!r.success || !r.shortcuts) { emit({ loaded: true }); return; }
    const server: Raw = { editor: r.shortcuts.editor ?? null, studio: r.shortcuts.studio ?? null };
    // Keys this browser had before they moved to the account go up once.
    for (const set of ['editor', 'studio'] as const) if (server[set] === null && cached[set] !== null) { server[set] = cached[set]; queueSave(set); }
    writeCache(userId, server);
    emit({ raw: server, loaded: true });
  })();
}

function queueSave(set: ShortcutSetId): void {
  const old = timers.get(set);
  if (old) clearTimeout(old);
  timers.set(set, setTimeout(() => { timers.delete(set); void save(set); }, 400));
}

const isDefault = (raw: unknown): boolean => {
  const r = raw as { preset?: string; changed?: Record<string, unknown> } | null;
  return !r || ((r.preset ?? 'cue') === 'cue' && Object.keys(r.changed ?? {}).length === 0);
};

async function save(set: ShortcutSetId): Promise<void> {
  const raw = state.raw[set];
  const r = (await api.put(`/api/prefs/shortcuts/${set}`, { prefs: isDefault(raw) ? null : raw })) as { success?: boolean; message?: string };
  if (r.success) { if (state.error) emit({ error: '' }); return; }
  logger.warn('Saving shortcuts failed', { set, message: r.message });
  emit({ error: r.message && r.message !== 'Request failed' ? r.message : 'Your shortcuts could not be saved to your account. They work in this browser for now.' });
}

/** Changes one set: at once on this page and in this browser, on the account a moment later. */
export function setShortcuts(set: ShortcutSetId, prefs: unknown): void {
  if (!state.userId) { emit({ raw: { ...state.raw, [set]: prefs } }); return; }
  const raw = { ...state.raw, [set]: prefs };
  writeCache(state.userId, raw);
  emit({ raw });
  queueSave(set);
}
