'use client';

import { useCallback, useState } from 'react';
import { anglesOf, autoAngles, withAngles, type AutoOptions } from '@/lib/edit/angles';
import { logger } from '@/lib/logger';
import type { Editor } from '../editor';
import { listen } from '../layout/useFollow';

/**
 * Auto switch (lib/edit/angles.ts autoAngles): who is talking in the edit's own take, from the
 * transcript or each voice (layout/useFollow.ts listen), becomes camera switches on the Camera row.
 * They replace the take's switches in one undo step and are plain switches after: drag, delete or
 * change any of them (Descript turns its automatic multicam into editable scenes the same way).
 */

export type AutoState = { step: 'idle' } | { step: 'working' } | { step: 'done'; switches: number } | { step: 'failed'; message: string };

export function useAutoAngles(editor: Editor) {
  const [state, setState] = useState<AutoState>({ step: 'idle' });
  const run = useCallback(async (options: Partial<AutoOptions>) => {
    setState({ step: 'working' });
    try {
      const heard = await listen(editor);
      const { store, source } = editor;
      const made = autoAngles(heard.talks, anglesOf(source.people, store.current()), source.duration, options);
      if (!made) { setState({ step: 'failed', message: 'Could not hear who is talking in this take.' }); return; }
      // The take's own switches are replaced; switches on added sources (their own slots) are kept.
      const kept = (store.current().angles ?? []).filter((a) => a.at >= source.duration);
      const next = withAngles(store.current(), [...made, ...kept]);
      if (next) store.commit(next, 'Switched cameras automatically');
      setState({ step: 'done', switches: made.length });
    } catch (e) {
      logger.warn('editor: auto switch failed', e);
      setState({ step: 'failed', message: 'That did not work. Try again.' });
    }
  }, [editor]);
  return { state, run };
}
