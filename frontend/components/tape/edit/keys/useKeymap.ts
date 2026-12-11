'use client';

import { ACTIONS } from '@/lib/edit/keymap';
import { useKeyset, type Keymap } from '@/lib/keys/useKeyset';

/**
 * The person's editor keys. Kept on their account (decision changed
 * 2026-12-10, tracker edit-custom-shortcuts: they used to live in this
 * browser only), so a rebind follows them to every computer; the store is
 * lib/keys/shortcutStore.ts. Rebound here (keys/ShortcutSheet.tsx) or in
 * Settings > Keyboard shortcuts.
 */

export type { Keymap } from '@/lib/keys/useKeyset';

export function useKeymap(): Keymap {
  return useKeyset('editor', ACTIONS);
}
