'use client';

import { useMemo } from 'react';
import { timecode } from '@/lib/edit/timeline';
import { placeInEdit, threadsOf } from '@/lib/review/anchors';
import { useOwnerComments } from '@/lib/review/useOwnerComments';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { PAD_X, RULER_H } from '../timeline/geometry';
import { COMMENTS_PANEL } from './CommentsPanel';

/**
 * Review comments on the timeline (Frame.io's avatars on the scrubber): one
 * round pin per open thread at the moment it plays now, with a lime band
 * under the ruler for a range. Clicking a pin jumps the playhead there and
 * opens the Comments panel. Resolved threads and threads on removed parts get
 * no pin (they stay in the panel).
 */

export function CommentPins({ editor, pps, from, to }: { editor: Editor; pps: number; /** Only pins in this stretch of content pixels are rendered. */ from: number; to: number }) {
  const c = useOwnerComments({ edit: editor.editId });
  const doc = editor.store.doc;
  const duration = editor.source.duration;
  const threads = useMemo(() => threadsOf(c.set?.comments ?? [], (x) => placeInEdit(doc, duration, x.at ?? 0, x.end)), [c.set, doc, duration]);
  return (
    <>
      {threads.map((t) => {
        if (t.time === null || t.root.resolved) return null;
        const x = PAD_X + t.time * pps;
        const w = t.end !== null ? Math.max(2, (t.end - t.time) * pps) : 0;
        if (x + w < from || x > to) return null;
        const label = `Comment by ${t.root.author.name} at ${timecode(t.time)}: ${t.root.body.slice(0, 80)}`;
        return (
          <div key={t.root.id} className="contents">
            {w > 0 && <div aria-hidden className="pointer-events-none absolute z-[3] h-[4px] rounded-full bg-[#C7F000] ring-1 ring-black" style={{ left: x, width: w, top: RULER_H - 5 }} />}
            <button type="button" data-role="button" data-testid="comment-pin" data-comment={t.root.id} aria-label={label} title={label}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => { editor.player.seek(t.time as number); editor.show(COMMENTS_PANEL); }}
              className={`absolute z-[5] grid h-[18px] w-[18px] -translate-x-1/2 place-items-center rounded-full border-[1.5px] border-black bg-white text-[10px] font-bold text-black shadow-[0_2px_0_0_#000] hover:bg-[#C7F000] ${FOCUS}`}
              style={{ left: x, top: 1 }}>
              {t.root.author.name.charAt(0).toUpperCase()}
            </button>
          </div>
        );
      })}
    </>
  );
}
