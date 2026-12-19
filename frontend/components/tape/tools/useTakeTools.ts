'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { recordingActions, toolById, type RecordingRef, type ToolId } from '@/lib/tools/registry';
import { runToolOn } from '@/lib/tools/api';
import type { Command } from '../home/CommandK';

/**
 * The take page's tools: ⌘K context actions on this recording ("Make clips
 * from Episode 12"), and `show`, which opens the tab a tool's result is on
 * and brings its part into view (`[data-tool-target=<tool>]`: captions,
 * chapters, translate, clean audio); `runs` counts runs so those parts reload. `asked` is `?tool=` from a link
 * (lib/tools/registry.ts resultHref).
 */
export function useTakeTools(rec: RecordingRef | null, asked: string | null, setMode: (tab: string) => void, mode: string) {
  const { showToast } = useToast();
  const [focus, setFocus] = useState<ToolId | null>(toolById(asked)?.id ?? null);
  // Bumped after each run, so the parts showing a result load it again (their keys carry it).
  const [runs, setRuns] = useState(0);

  const show = useCallback((tool: ToolId) => {
    const t = toolById(tool);
    if (!t) return;
    setFocus(tool);
    setRuns((n) => n + 1);
    setMode(t.tab);
  }, [setMode]);

  // The part loads after the tab opens: look for it for a few seconds, then stop.
  useEffect(() => {
    if (!focus || toolById(focus)?.tab !== mode) return;
    let tries = 0;
    const timer = window.setInterval(() => {
      const el = document.querySelector<HTMLElement>(`[data-tool-target="${focus}"]`);
      if (el || ++tries > 20) {
        window.clearInterval(timer);
        el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    }, 150);
    return () => window.clearInterval(timer);
  }, [focus, mode]);

  const commands: Command[] = useMemo(() => (rec ? recordingActions(rec).map((a) => ({
    id: a.id, label: a.label, hint: 'This recording', keywords: a.keywords,
    run: () => {
      void runToolOn(rec.id, a.tool).then((out) => {
        showToast(out.ok ? 'success' : 'error', out.message);
        if (out.ok) show(a.tool);
      });
    },
  })) : []), [rec?.id, rec?.key, rec?.name, show, showToast]); // eslint-disable-line react-hooks/exhaustive-deps -- rec is rebuilt each render; its fields are the deps

  return { commands, show, focus, runs };
}
