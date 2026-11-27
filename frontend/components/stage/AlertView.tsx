'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { Layer } from '@/lib/stage/scene';
import { alertTemplate, formatAlert } from '@/lib/stage/alerts';

/**
 * The Alerts layer (lib/stage/alerts.ts): the playing alert as a card that
 * pops in and out, Streamlabs Alert Box style (one at a time, headline with
 * the kind's colour, the viewer's note under it). Sound and the spoken line
 * play only in the stream output, so the host's microphone never picks them
 * up from the studio speakers. In the scene editor it shows the follow
 * template so the box can be placed.
 */

function AlertSound({ sound, speech, asset }: { sound: string; speech: string; asset: (src: string) => string }) {
  // The voice waits for the sound effect, then speaks.
  const [speak, setSpeak] = useState(!sound);
  const voice = useRef<HTMLAudioElement>(null);
  useEffect(() => { if (speak) void voice.current?.play().catch(() => undefined); }, [speak]);
  return (
    <>
      {sound && <audio src={asset(sound)} autoPlay onEnded={() => setSpeak(true)} onError={() => setSpeak(true)} />}
      {speech && <audio ref={voice} src={asset(speech)} preload="auto" />}
    </>
  );
}

function Card({ text, message, color, p }: { text: string; message: string; color: string; p: Layer['props'] }) {
  const size = Number(p.size) || 3;
  return (
    <div className="flex h-full w-full flex-col items-center justify-center overflow-hidden text-center"
      style={{ background: String(p.background), color: String(p.textColor), borderRadius: '1.2cqw', borderBottom: `${size * 0.18}cqw solid ${color}`, padding: '0.8cqw 1.6cqw', lineHeight: 1.15 }}>
      <p data-alert-text className="font-bold" style={{ fontSize: `${size}cqw` }}>{text}</p>
      {message && <p data-alert-message className="mt-[0.4cqw] opacity-90" style={{ fontSize: `${size * 0.6}cqw` }}>{message}</p>}
    </div>
  );
}

export function AlertView({ layer, edit, output, asset }: { layer: Layer; edit: boolean; output: boolean; asset: (src: string) => string }) {
  const p = layer.props;
  const live = typeof p.live === 'string' && p.live ? p.live : '';
  if (edit && !live) {
    const tpl = alertTemplate(p, 'follow');
    return <div className="h-full w-full opacity-80"><Card text={formatAlert(tpl.text, { name: 'Ada' })} message="" color={tpl.color} p={p} /></div>;
  }
  return (
    <AnimatePresence>
      {live && (
        <motion.div key={live} className="h-full w-full" data-alert={live}
          initial={{ opacity: 0, scale: 0.85, y: '-12%' }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.92 }}
          transition={{ type: 'spring', stiffness: 380, damping: 26 }}>
          <Card text={String(p.liveText)} message={String(p.liveMessage ?? '')} color={String(p.liveColor)} p={p} />
          {output && <AlertSound sound={String(p.liveSound ?? '')} speech={String(p.liveSpeech ?? '')} asset={asset} />}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
