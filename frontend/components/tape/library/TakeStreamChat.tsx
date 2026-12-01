'use client';

import { useEffect, useState } from 'react';
import { Download, MessageSquare, Trash2 } from 'lucide-react';
import { useConfirm } from '@/components/cue/ConfirmDialog';
import { BTN_SECONDARY, CHIP, LIST_CARD } from '../ui';
import { PLATFORM_LABEL, REMOVED_LINE, takeClock } from '@/lib/studio/streamChat';
import { chatSummary, deleteTakeChat, loadTakeChat, takeChatExportUrl, type SavedChatMessage } from '@/lib/studio/takeChat';

/**
 * A take's viewer chat in the Library (the session's Chat tab). References:
 * - Restream: chat export after the show (CSV), the most asked-for chat
 *   feature on their ideas board.
 * - Twitch VOD chat replay / YouTube's live chat replay: every message at
 *   its moment in the recording, not at the wall-clock time.
 * So: a plain list in take order with the take time first, the platform and
 * the person, the text as the crew saw it (blocked words masked), and what
 * the crew did (hidden, removed); CSV and JSON downloads; Delete chat for
 * the owner, confirmed once.
 */

function Row({ m }: { m: SavedChatMessage }) {
  return (
    <li className="flex gap-3 px-4 py-2.5 text-[14px]">
      <span className="w-14 shrink-0 tabular-nums text-[#4A4E55]">{takeClock(m.takeMs)}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
          <span className="rounded-full bg-black px-2 py-0.5 text-[12px] font-medium text-white">{PLATFORM_LABEL[m.platform]}</span>
          <span className="font-semibold">{m.author}</span>
          {m.highlight && <span className="rounded-full border-[1.5px] border-black bg-[#C7F000] px-2 py-0.5 text-[12px] font-semibold">{m.highlight.label}</span>}
          {m.hidden && <span className={CHIP}>Hidden in the studio</span>}
          {m.removed && <span className={CHIP}>{REMOVED_LINE[m.removed]}</span>}
        </div>
        <p className={`mt-0.5 break-words ${m.removed || m.hidden ? 'text-[#4A4E55]' : 'text-black'}`}>{m.masked}</p>
      </div>
    </li>
  );
}

export function TakeStreamChat({ takeId, canDelete }: { takeId: string; canDelete: boolean }) {
  const [list, setList] = useState<SavedChatMessage[] | null>(null);
  const [problem, setProblem] = useState('');
  const { confirm, dialog } = useConfirm();
  useEffect(() => {
    let live = true;
    void loadTakeChat(takeId).then((r) => { if (!live) return; if (r.ok) setList(r.messages); else setProblem(r.message); });
    return () => { live = false; };
  }, [takeId]);
  const remove = async () => {
    if (!(await confirm({ title: 'Delete this take’s chat?', body: 'The saved viewer messages go for good. The chat on YouTube or Twitch is not touched.', confirmLabel: 'Delete chat' }))) return;
    const r = await deleteTakeChat(takeId);
    if (r.ok) setList([]); else setProblem(r.message);
  };
  if (problem) return <p role="status" className="text-[15px] text-black">{problem}</p>;
  if (!list) return <p role="status" className="text-[15px] text-[#4A4E55]">Loading the chat…</p>;
  if (!list.length) {
    return (
      <div className="max-w-[560px]" data-testid="take-chat-empty">
        <MessageSquare className="mb-2 h-6 w-6 text-black/30" aria-hidden="true" />
        <p className="text-[15px] font-medium">No stream chat was saved with this take</p>
        <p className="mt-1 text-[14px] text-[#4A4E55]">When you record while live, messages from YouTube, Twitch and your watch page are saved here at their moment in the take.</p>
      </div>
    );
  }
  return (
    <div className="space-y-4" data-testid="take-chat">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[15px] text-[#4A4E55]">{chatSummary(list)}</p>
        <div className="flex flex-wrap gap-2">
          <a href={takeChatExportUrl(takeId, 'csv')} download className={BTN_SECONDARY}><Download size={15} aria-hidden /> CSV</a>
          <a href={takeChatExportUrl(takeId, 'json')} download className={BTN_SECONDARY}><Download size={15} aria-hidden /> JSON</a>
          {canDelete && <button type="button" onClick={() => void remove()} className={BTN_SECONDARY}><Trash2 size={15} aria-hidden /> Delete chat</button>}
        </div>
      </div>
      <ul className={LIST_CARD} aria-label="Stream chat saved with this take">
        {list.map((m) => <Row key={m.id} m={m} />)}
      </ul>
      {dialog}
    </div>
  );
}
