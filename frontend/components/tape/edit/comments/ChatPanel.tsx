'use client';

import { useEffect, useMemo, useState } from 'react';
import { sourceToEdited } from '@/lib/edit/doc';
import { PLATFORM_LABEL, REMOVED_LINE, takeClock } from '@/lib/studio/streamChat';
import { chatSummary, loadTakeChat, type SavedChatMessage } from '@/lib/studio/takeChat';
import { FOCUS } from '../../ui';
import type { Editor } from '../editor';

/**
 * The editor's Chat panel: the viewer chat saved with the take, in the order
 * it plays. References: Twitch VOD chat replay and YouTube's live chat replay
 * (each message at its moment in the video) and Descript's comments beside
 * the script (click to go there). A message is placed on the edit through
 * the take's own clock (SOURCE seconds), so cuts move it with its moment; a
 * message whose moment was cut stays listed as "On a removed part". Useful
 * for finding the moments chat reacted to while cutting.
 */

export const CHAT_PANEL = 'chat';

interface Placed { m: SavedChatMessage; at: number | null }

export function ChatPanel({ editor }: { editor: Editor }) {
  const { source, store, player } = editor;
  const [list, setList] = useState<SavedChatMessage[] | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let live = true;
    void loadTakeChat(source.recordingId).then((r) => { if (!live) return; if (r.ok) setList(r.messages); else setProblem(r.message); });
    return () => { live = false; };
  }, [source.recordingId]);
  const doc = store.doc;
  const placed = useMemo<Placed[]>(() => (list ?? []).map((m) => ({ m, at: sourceToEdited(doc, m.takeMs / 1000) })), [list, doc]);
  return (
    <div className="space-y-3 p-3" data-testid="chat-panel">
      <h2 className="text-[14px] font-semibold">Stream chat</h2>
      {problem && <p role="status" className="text-[13px] text-black">{problem}</p>}
      {!list && !problem && <p className="text-[13px] text-[#6B6F76]">Loading the chat…</p>}
      {list && list.length === 0 && <p className="text-[13px] text-[#4A4E55]">No viewer chat was saved with this take. Chat from YouTube, Twitch and the watch page is saved when you record while live.</p>}
      {list && list.length > 0 && <p className="text-[13px] text-[#4A4E55]">{chatSummary(list)}. Click one to go to that moment.</p>}
      <ul className="space-y-1">
        {placed.map(({ m, at }) => (
          <li key={m.id}>
            <button type="button" disabled={at === null} onClick={() => { if (at !== null) player.seek(at); }}
              className={`w-full rounded-[12px] px-2.5 py-2 text-left hover:bg-white disabled:cursor-default disabled:hover:bg-transparent ${FOCUS}`}>
              <span className="flex flex-wrap items-center gap-1.5 text-[12px]">
                <span className="tabular-nums text-[#4A4E55]">{at === null ? 'On a removed part' : takeClock(at * 1000)}</span>
                <span className="rounded-full bg-black px-1.5 py-0.5 font-medium text-white">{PLATFORM_LABEL[m.platform]}</span>
                <span className="font-semibold text-black">{m.author}</span>
                {m.highlight && <span className="rounded-full border border-black bg-[#C7F000] px-1.5 py-0.5 font-semibold text-black">{m.highlight.label}</span>}
              </span>
              <span className={`mt-0.5 block break-words text-[13px] ${m.removed || m.hidden || at === null ? 'text-[#6B6F76]' : 'text-black'}`}>
                {m.masked}{m.removed ? ` (${REMOVED_LINE[m.removed].toLowerCase()})` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
