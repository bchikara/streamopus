'use client';

import { useEffect, useRef } from 'react';
import type { ShapeMask } from '@/lib/edit/shapeMask';
import { MaskControls } from '../mask/MaskControls';
import { Section, type PictureTarget } from './controls';
import { pictureUi, usePictureUi } from './pictureUi';

/**
 * A camera's or screen's shape mask (lib/edit/shapeMask.ts; controls and research in mask/MaskControls.tsx). The
 * shape is placed on the tile itself through the preview's picture tool (PictureFrame.tsx draws mask/MaskHandles).
 */
export function MaskSection({ target }: { target: PictureTarget }) {
  const ui = usePictureUi();
  const mask = target.picture.mask;
  const editing = ui.tool?.kind === 'mask' && ui.tool.personId === target.personId && ui.tool.picture === target.kind && ui.tool.src === target.src;
  const withMask = (next: ShapeMask | undefined) => ({ ...target.picture, mask: next });
  // The tool's callback runs after later renders: it reads the newest target.
  const latest = useRef(target);
  useEffect(() => { latest.current = target; });
  const onEdit = (on: boolean) => {
    if (!on) { if (editing) pictureUi.setTool(null); return; }
    pictureUi.setTool({
      kind: 'mask', personId: target.personId, picture: target.kind, src: target.src,
      onChange: (next, done) => {
        const t = latest.current;
        t.preview({ ...t.picture, mask: next });
        if (done) t.settle(`${t.name}: moved the mask`);
      },
    });
  };
  // Turning the mask off takes the handles away.
  useEffect(() => { if (!mask && editing) pictureUi.setTool(null); }, [mask, editing]);
  return (
    <Section title="Mask">
      <MaskControls mask={mask} name={target.name} editing={editing} onEdit={onEdit}
        set={(next, label) => target.set(withMask(next), label)} preview={(next) => target.preview(withMask(next))} settle={target.settle} />
    </Section>
  );
}
