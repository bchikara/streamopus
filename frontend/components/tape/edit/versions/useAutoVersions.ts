'use client';

import { useEffect, useRef } from 'react';
import type { EditDoc } from '@/lib/edit/doc';
import { isBigStep } from '@/lib/edit/versionDiff';
import { keepAutoVersion } from '@/lib/edit/versionsApi';
import { logger } from '@/lib/logger';
import type { EditStore } from '../useEditDoc';

/**
 * Before a big one-shot change ("Remove all silences", "Follow the speaker",
 * a restore), what was on screen is kept as an automatic version, so a
 * sweeping change can be walked back even after many later edits (undo alone
 * would mean undoing those too). Watched from outside the commands, so no
 * command has to remember to call it: any single step that changes many cuts
 * or many layout sections counts. The server skips a version identical to
 * the newest one.
 */

export function useAutoVersions(editId: string, store: EditStore): void {
  const prev = useRef<EditDoc>(store.base());
  const { doc, base, undoLabel } = store;
  useEffect(() => {
    const now = base();
    const before = prev.current;
    if (now === before) return;
    prev.current = now;
    if (!isBigStep(before, now)) return;
    const name = undoLabel ? `Before: ${undoLabel}`.slice(0, 120) : 'Before a big change';
    void keepAutoVersion(editId, before, name).then((ok) => { if (!ok) logger.warn('editor: automatic version not kept', { editId }); });
  }, [doc, base, undoLabel, editId]);
}
