'use client';

import { useState } from 'react';
import { Box, FileCode2 } from 'lucide-react';
import type { Socket } from 'socket.io-client';
import type { Scene } from '@/lib/stage/scene';
import { liveSourceLayers } from '@/lib/stage/liveSources';
import { FOCUS } from '@/components/tape/ui';
import { CodeDesk } from './CodeDesk';
import { ModelDesk } from './ModelDesk';

/**
 * Live code and 3D sources on air (tracker live-presentation-misc): one pill
 * per source in the stage's bottom-left corner, beside the slide controls'
 * bottom-right, the way StreamYard and Riverside keep presentation controls on
 * the stage instead of in a side panel. A pill opens that source's desk; one
 * desk at a time. Nothing shows when the program has no such source.
 */

const PILL = `flex items-center gap-1.5 rounded-full border-2 border-black py-1 pl-2.5 pr-3 text-[13px] font-semibold shadow-[0_3px_0_0_#000] ${FOCUS}`;

export function LiveSourceControls({ scene, socket, sessionId }: { scene: Scene; socket: Socket | null; sessionId: string }) {
  const list = liveSourceLayers(scene);
  const [open, setOpen] = useState<string | null>(null);
  const layer = list.find((l) => l.id === open) ?? null;
  if (!list.length) return null;
  const close = () => setOpen(null);
  return (
    <>
      <div role="group" aria-label="Live sources" className="absolute bottom-3 left-3 z-20 flex max-w-[60%] flex-wrap gap-1.5">
        {list.map((l) => {
          const code = l.props.kind === 'code';
          const Icon = code ? FileCode2 : Box;
          const on = open === l.id;
          return (
            <button key={l.id} type="button" aria-expanded={on} data-testid={`live-source-${l.id}`} onClick={() => setOpen(on ? null : l.id)}
              className={`${PILL} ${on ? 'bg-black text-white' : 'bg-white text-black hover:bg-[#F6F7F8]'}`}>
              <Icon size={15} aria-hidden="true" />
              <span className="max-w-[160px] truncate">{l.name}</span>
              <span className={`font-normal ${on ? 'text-white/80' : 'text-[#4A4E55]'}`}>{code ? 'Edit code' : 'Turn'}</span>
            </button>
          );
        })}
      </div>
      {layer?.props.kind === 'code' && <CodeDesk key={layer.id} layer={layer} socket={socket} sessionId={sessionId} onClose={close} />}
      {layer?.props.kind === 'model' && <ModelDesk key={layer.id} layer={layer} socket={socket} sessionId={sessionId} onClose={close} />}
    </>
  );
}
