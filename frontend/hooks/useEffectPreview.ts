'use client';

import { useEffect, useRef, useState } from 'react';
import { LocalVideoTrack } from 'livekit-client';
import type { BackgroundProcessor } from '@livekit/track-processors';
import { ChromaKeyProcessor } from '@/lib/video/ChromaKeyProcessor';
import type { VideoEffect } from '@/types/media';

/**
 * A camera preview with the chosen effect applied (blur, a background image,
 * or green screen), as the green room and Settings show it. Returns the
 * processed stream, or the plain one while nothing is applied.
 */
export function useEffectPreview(stream: MediaStream | null, effect: VideoEffect | null | undefined): MediaStream | null {
  // Live-effect preview for the MAIN camera box. ONE processor + ONE track are
  // reused across effect changes (switchTo avoids reinit/bleed); a serialized
  // queue guarantees rapid clicks apply in order with no overlapping builds.
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const previewTrackRef = useRef<LocalVideoTrack | null>(null);
  const processorRef = useRef<ReturnType<typeof BackgroundProcessor> | null>(null);
  const chromaRef = useRef<ChromaKeyProcessor | null>(null);
  const effectQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    const src = stream?.getVideoTracks()[0];
    const eff = effect;
    const blur = eff?.type === 'blur' ? Number(eff.value) : 0;
    const bg = eff?.type === 'background' ? eff.value : null;
    const isChroma = eff?.type === 'chroma';
    const aiEffect = blur > 0 || !!bg;
    const aiOpts = bg
      ? { mode: 'virtual-background' as const, imagePath: bg }
      : { mode: 'background-blur' as const, blurRadius: blur };

    const teardownAi = () => { try { previewTrackRef.current?.stop(); } catch {} previewTrackRef.current = null; processorRef.current = null; };
    const teardownChroma = () => { try { chromaRef.current?.destroy(); } catch {} chromaRef.current = null; };

    // Serialize so rapid changes apply in order (no overlap/bleed).
    effectQueueRef.current = effectQueueRef.current.then(async () => {
      if (!stream || !src) { teardownAi(); teardownChroma(); setPreviewStream(stream); return; }

      // GREEN SCREEN (chroma key) — our WebGL processor.
      if (isChroma) {
        teardownAi();
        try {
          const cfg = { ...eff!.chroma, backgroundUrl: eff!.chroma?.backgroundUrl ?? null };
          if (chromaRef.current?.processedTrack) {
            await chromaRef.current.update(cfg);
          } else {
            const proc = new ChromaKeyProcessor(cfg);
            await proc.init({ kind: 'video' as never, track: src.clone() });
            chromaRef.current = proc;
            setPreviewStream(proc.processedTrack ? new MediaStream([proc.processedTrack]) : stream);
          }
        } catch { setPreviewStream(stream); }
        return;
      }

      teardownChroma();

      // AI blur / background — LiveKit processor (GPU, single pipeline).
      if (!aiEffect) { teardownAi(); setPreviewStream(stream); return; }
      // Loaded only when an AI effect is on (MediaPipe is heavy).
      const { BackgroundProcessor: makeProcessor, supportsModernBackgroundProcessors } = await import('@livekit/track-processors');
      if (!supportsModernBackgroundProcessors()) { teardownAi(); setPreviewStream(stream); return; }
      try {
        if (previewTrackRef.current && processorRef.current) {
          await processorRef.current.switchTo(aiOpts);
        } else {
          const lvt = new LocalVideoTrack(src.clone());
          const proc = makeProcessor({ ...aiOpts, segmenterOptions: { delegate: 'GPU' } }, undefined);
          await lvt.setProcessor(proc);
          previewTrackRef.current = lvt;
          processorRef.current = proc;
          setPreviewStream(new MediaStream([lvt.mediaStreamTrack]));
        }
      } catch { setPreviewStream(stream); }
    });
  }, [stream, effect]);

  useEffect(() => () => { try { previewTrackRef.current?.stop(); } catch {} try { chromaRef.current?.destroy(); } catch {} }, []);
  return previewStream || stream;
}
