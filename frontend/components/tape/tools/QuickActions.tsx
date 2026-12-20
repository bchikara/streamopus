'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, Loader2, Sparkles, Wand2 } from 'lucide-react';
import { useMenu } from '@/lib/a11y/useMenu';
import { useToast } from '@/contexts/ToastContext';
import { TOOLS, recordingActions, resultHref, type RecordingRef, type ToolId } from '@/lib/tools/registry';
import { runToolOn } from '@/lib/tools/api';
import { BTN_SECONDARY, ICON_BTN_SM, MENU, MENU_ITEM } from '../ui';
import { ToolIcon } from './ToolIcon';
import { openAskCue, recordingToPostsTask } from '@/lib/agent/view';

/**
 * Quick actions on a recording (Adobe Express: the same Quick Actions on a
 * file's own menu as in the tools hub; Descript's one AI tools list): every
 * tool, one click each. The tool starts on the server, then the take page
 * opens where its result lands. Used on Library rows (`icon`) and the take
 * page header. The last item hands the recording to Ask Cue (the first
 * agent job: clips, posts and a schedule, each waiting for approval); the
 * take page shows that as its own button and passes `askCue={false}`.
 */

export function QuickActions({ recording, icon = false, align = 'right', onTake, askCue = true }: { recording: RecordingRef; icon?: boolean; /** Which edge the menu lines up with. */ align?: 'left' | 'right'; /** On the take page: show the result here instead of navigating. */ onTake?: (tool: ToolId, tab: string) => void; askCue?: boolean }) {
  const m = useMenu();
  const router = useRouter();
  const { showToast } = useToast();
  const [busy, setBusy] = useState<ToolId | null>(null);
  const actions = recordingActions(recording);
  const run = async (tool: ToolId) => {
    m.setOpen(false);
    setBusy(tool);
    const out = await runToolOn(recording.id, tool);
    setBusy(null);
    if (!out.ok) { showToast('error', out.message); return; }
    showToast('success', out.message);
    if (onTake) onTake(tool, out.tab); else router.push(resultHref(recording, tool));
  };
  return (
    <div className="relative">
      <button ref={m.button} type="button" aria-haspopup="menu" aria-expanded={m.open} aria-label={icon ? `Tools for ${recording.name}` : undefined} title={icon ? 'Tools' : undefined}
        data-testid="quick-actions" onClick={() => m.setOpen((o) => !o)} className={icon ? ICON_BTN_SM : BTN_SECONDARY}>
        {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Wand2 size={15} aria-hidden />}{!icon && <> Tools <ChevronDown size={15} aria-hidden /></>}
      </button>
      {m.open && (
        <div ref={m.box} role="menu" aria-label={`Tools for ${recording.name}`} onKeyDown={m.onKeyDown} className={`absolute ${align === 'left' ? 'left-0' : 'right-0'} top-full z-30 mt-2 w-[min(280px,calc(100vw-32px))] ${MENU}`}>
          {actions.map((a) => {
            const tool = TOOLS.find((t) => t.id === a.tool);
            return (
              <button key={a.id} role="menuitem" type="button" data-tool={a.tool} onClick={() => void run(a.tool)} className={MENU_ITEM}>
                {tool && <ToolIcon icon={tool.icon} size={15} />} <span className="truncate">{tool?.label}</span>
              </button>
            );
          })}
          {askCue && (
            <button role="menuitem" type="button" data-testid="quick-ask-cue" onClick={() => { m.setOpen(false); openAskCue({ task: recordingToPostsTask(recording.name) }); }} className={`${MENU_ITEM} mt-1 border-t border-[#E3E5E8] pt-2.5`}>
              <Sparkles size={15} aria-hidden /> <span className="truncate">Turn into posts with Ask Cue</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
