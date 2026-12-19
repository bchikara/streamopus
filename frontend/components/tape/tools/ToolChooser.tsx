'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Loader2 } from 'lucide-react';
import { TOOLS, resultHref, type ToolId } from '@/lib/tools/registry';
import { runToolOn } from '@/lib/tools/api';
import { FOCUS, LIST_CARD } from '../ui';
import { ToolIcon } from './ToolIcon';

/**
 * The small chooser after a file is in (Adobe Express Quick Actions: pick one
 * task, get the result; Riverside shows the result on the recording). One
 * click starts the tool on the server (lib/tools/api.ts runToolOn) and the
 * row turns into a link to where the result lands. Inline, never a dialog
 * over the page. `only` narrows it to one tool (the hub opened on a tool).
 */

type RowState = { busy?: boolean; message?: string; error?: string };

export function ToolChooser({ recording, only, onStarted }: { recording: { key: string; id: string; name: string }; only?: ToolId; onStarted?: (tool: ToolId) => void }) {
  const [rows, setRows] = useState<Partial<Record<ToolId, RowState>>>({});
  const tools = only ? TOOLS.filter((t) => t.id === only) : TOOLS;
  const run = async (tool: ToolId) => {
    setRows((r) => ({ ...r, [tool]: { busy: true } }));
    const out = await runToolOn(recording.id, tool);
    setRows((r) => ({ ...r, [tool]: out.ok ? { message: out.message } : { error: out.message } }));
    if (out.ok) onStarted?.(tool);
  };
  return (
    <ul className={LIST_CARD} aria-label={`Tools for ${recording.name}`} data-testid="tool-chooser">
      {tools.map((t) => {
        const s = rows[t.id] ?? {};
        const done = Boolean(s.message);
        return (
          <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-tool={t.id}>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#F6F7F8]"><ToolIcon icon={t.icon} size={17} /></span>
            <div className="min-w-[180px] flex-1">
              <p className="text-[15px] font-semibold">{t.label}</p>
              <p role={s.error ? 'alert' : undefined} className={`text-[13px] ${s.error ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`}>{s.error ?? s.message ?? t.line}</p>
            </div>
            {done
              ? <Link href={resultHref(recording, t.id)} data-testid={`tool-open-${t.id}`} className={`inline-flex items-center gap-1 rounded-full border-[1.5px] border-black px-3.5 py-1.5 text-[14px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}>Open <ArrowRight size={14} aria-hidden /></Link>
              : <button type="button" onClick={() => void run(t.id)} disabled={s.busy} data-testid={`tool-run-${t.id}`} className={`inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black px-3.5 py-1.5 text-[14px] font-medium hover:bg-[#F6F7F8] disabled:opacity-60 ${FOCUS}`}>
                  {s.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} {s.error ? 'Try again' : t.label === 'Transcript' ? 'Transcribe' : 'Start'}
                </button>}
          </li>
        );
      })}
    </ul>
  );
}
