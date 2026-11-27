'use client';

import { useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import { api } from '@/lib/api';
import { useSocket } from '@/contexts/SocketContext';
import { parseLiveViewers, STATUS_TEXT, watchingText, type LiveViewers as Viewers } from '@/lib/studio/viewers';

/**
 * How many people are watching, in the studio's top bar while live (host and
 * producers). Reference: YouTube Live Control Room and Twitch's stream
 * manager both keep one concurrent number with an eye next to the live
 * state, the per-platform split one hover away; Restream shows the sum over
 * destinations the same way. The number is pushed by the server every ~30 s
 * (`viewers`, backend services/viewers/collector.ts), read once on mount, so
 * this adds no timer to the studio and re-renders only itself. Hidden while
 * no destination can report a number.
 */
export function LiveViewers({ sessionId }: { sessionId: string }) {
  const { socket } = useSocket();
  const [v, setV] = useState<Viewers | null>(null);

  useEffect(() => {
    let alive = true;
    void api.get<unknown>(`/api/livekit/viewers?roomName=${encodeURIComponent(sessionId)}`).then((r) => {
      const parsed = parseLiveViewers((r as unknown as { viewers?: unknown }).viewers);
      if (alive && parsed) setV(parsed);
    });
    return () => { alive = false; };
  }, [sessionId]);

  useEffect(() => {
    if (!socket) return;
    const onPush = (raw: unknown) => {
      const parsed = parseLiveViewers(raw);
      if (parsed && parsed.sessionId === sessionId) setV(parsed);
    };
    socket.on('viewers', onPush);
    return () => { socket.off('viewers', onPush); };
  }, [socket, sessionId]);

  if (!v?.live || v.total === null) return null;
  const split = v.dests.map((d) => (d.status === 'counting' && d.n !== null ? `${d.label}: ${d.n}` : `${d.label}: ${STATUS_TEXT[d.status] || 'no count'}`)).join('\n');
  return (
    <span role="status" data-testid="live-viewers" title={split} aria-label={`${watchingText(v.total)}. ${split.replace(/\n/g, '. ')}`}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border-[1.5px] border-[#C9CDD2] bg-white px-2.5 py-1 text-[13px] font-medium tabular-nums">
      <Eye size={14} aria-hidden="true" />
      {watchingText(v.total)}
    </span>
  );
}
