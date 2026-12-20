'use client';

import { useEffect, useMemo, useState } from 'react';
import { Share2 } from 'lucide-react';
import { editedToSource } from '@/lib/edit/doc';
import { sourceEndAt } from '@/lib/edit/anchor';
import { listExports } from '@/lib/edit/exportsApi';
import { placeInEdit, threadsOf } from '@/lib/review/anchors';
import { useOwnerComments } from '@/lib/review/useOwnerComments';
import { CommentComposer } from '../../review/CommentComposer';
import { CommentThreads } from '../../review/CommentThreads';
import { ShareDialog, type ShareChoice } from '../../review/ShareDialog';
import { BTN_SECONDARY } from '../../ui';
import type { Editor } from '../editor';

/**
 * The editor's Comments panel (Frame.io's comment list beside the player,
 * Descript's comments that stay on their words): every thread on the edit,
 * from the owner and from reviewers on its exports, in the order they play.
 * A comment is written at the playhead (or over a range ending at it) and is
 * stored at the SOURCE moment shown there, so later cuts move it with its
 * content (lib/review/anchors.ts); a thread whose moment was cut stays here
 * as "On a removed part". Share for review makes a link to a finished export
 * (the edit's maker only; teammates read, comment and, as editors, resolve).
 */

export const COMMENTS_PANEL = 'comments';

/** `?comment=<id>` (from a notification) opens the panel on that thread. */
export function useAskedComment(): string | null {
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => { setAsked(new URLSearchParams(window.location.search).get('comment')); }, []);
  return asked;
}

function useShareChoices(editId: string, open: boolean): ShareChoice[] {
  const [choices, setChoices] = useState<ShareChoice[]>([]);
  useEffect(() => {
    if (!open) return;
    void listExports(editId).then((rows) => setChoices((rows ?? [])
      .filter((x) => x.status === 'ready' && (x.kind === 'video' || x.kind === 'audio'))
      .map((x) => ({ kind: 'export' as const, id: x.id, label: `${x.name} (${x.kind === 'audio' ? 'audio' : x.resolution ?? 'video'}, ${new Date(x.readyAt ?? x.createdAt).toLocaleDateString()})` }))));
  }, [editId, open]);
  return choices;
}

export function CommentsPanel({ editor }: { editor: Editor }) {
  const { editId, store, source, player } = editor;
  const c = useOwnerComments({ edit: editId });
  const asked = useAskedComment();
  const [sharing, setSharing] = useState(false);
  const choices = useShareChoices(editId, sharing);
  const doc = store.doc;
  const threads = useMemo(() => threadsOf(c.set?.comments ?? [], (x) => placeInEdit(doc, source.duration, x.at ?? 0, x.end)), [c.set, doc, source.duration]);
  // Pause where the comment is being written, as Frame.io does, so the time does not run away.
  const now = () => { if (editor.playing.playing) player.pause(); return player.time; };
  return (
    <div className="space-y-4 p-3" data-testid="comments-panel">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold">Comments</h2>
        {(!c.set || c.set.can.manageLinks) && <button type="button" data-testid="share-open" onClick={() => setSharing(true)} className={`${BTN_SECONDARY} px-3 py-1.5 text-[13px]`}><Share2 size={13} aria-hidden /> Share for review</button>}
      </div>
      <CommentComposer people={c.set?.people ?? []} now={now} placeholder="Comment at the playhead. Type @ to mention." allowInternal drawable
        onSend={async (body, m, opts) => {
          const at = m ? m.at : player.time;
          const src = editedToSource(doc, at);
          const end = m?.end !== undefined ? sourceEndAt(doc, m.end) : undefined;
          return c.post(body, { at: src, ...(end !== undefined && end > src ? { end } : {}) }, { ...(opts.internal ? { internal: true } : {}), ...(opts.shapes ? { shapes: opts.shapes } : {}) });
        }} />
      {c.error && <p role="status" className="text-[13px] text-[#C42A14]">{c.error}</p>}
      {!c.set && !c.error && <p className="text-[13px] text-[#6B6F76]">Loading comments…</p>}
      {c.set && <CommentThreads threads={threads} people={c.set.people} canComment actions={c} onSeek={(t) => player.seek(t)} focus={asked} />}
      <ShareDialog open={sharing} onClose={() => setSharing(false)} stream={{ edit: editId }} choices={choices} />
    </div>
  );
}
