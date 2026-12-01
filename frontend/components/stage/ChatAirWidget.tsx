'use client';

import type { Layer } from '@/lib/stage/scene';
import { CHAT_AIR_SOURCE, chatOfLayer } from '@/lib/stage/chatAir';

/**
 * A viewer comment as it goes out on the stream (lib/stage/chatAir.ts).
 * Pattern from StreamYard's and Ecamm's "show comment on screen": a
 * lower-third card, the commenter's name in the brand accent with where they
 * wrote from, the comment under it in large type, sliding in. Same shell and
 * sizes as the question card (InteractWidgets.tsx) so both read as one set.
 */

const ENTER = '@keyframes cue-air-in{from{transform:translateY(6%);opacity:0}to{transform:none;opacity:1}}@media (prefers-reduced-motion: reduce){.cue-air{animation:none!important}}';

export function ChatAirView({ p }: { p: Layer['props'] }) {
  const card = chatOfLayer(p);
  if (!card) return null;
  const size = Number(p.size) || 2.2;
  return (
    <div className="cue-air flex h-full w-full items-stretch overflow-hidden" style={{ background: String(p.background), color: String(p.color), borderRadius: '0.6cqw', animation: p.enter ? 'cue-air-in 0.4s cubic-bezier(0.2,0.8,0.2,1) both' : undefined }}>
      <style>{ENTER}</style>
      <span style={{ width: '0.6cqw', background: String(p.accent) }} />
      <div className="flex min-w-0 flex-col justify-center" style={{ padding: '0.8cqw 1.4cqw', gap: '0.4cqw' }}>
        <span className="truncate" style={{ fontSize: `${size * 0.5}cqw`, fontWeight: 700, color: String(p.accent) }}>
          {card.author}<span style={{ opacity: 0.75, fontWeight: 600, color: String(p.color) }}> · {CHAT_AIR_SOURCE[card.platform]}</span>
        </span>
        <span className="line-clamp-3" style={{ fontSize: `${size * 0.85}cqw`, fontWeight: 650, lineHeight: 1.2 }}>{card.text}</span>
      </div>
    </div>
  );
}
