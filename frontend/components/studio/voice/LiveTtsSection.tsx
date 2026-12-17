'use client';

import { useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { Room } from 'livekit-client';
import { BTN_PRIMARY_SM, BTN_SECONDARY, INPUT, LIST_CARD } from '@/components/tape/ui';
import { useParticipant } from '@/contexts/studioStores';
import { useVoices } from '@/components/tape/library/voicesData';
import { useLiveTts, type SpokenLine } from './useLiveTts';

/**
 * "Say on stream" for the host and producers: type a line, pick a stock voice, it plays on stream.
 * Pattern: StreamElements/Streamlabs TTS (a character cap, blocked words, a cooldown), typed by the crew
 * instead of viewers. The crew sees every line as it plays (who, voice, words); the activity log keeps it.
 */

const MAX = 200;

function LogLine({ line, me }: { line: SpokenLine; me: { id: string; name: string } }) {
  const p = useParticipant(line.by);
  const who = line.by === me.id ? 'You' : p?.userName || 'A producer';
  return <li className="px-3 py-2 text-[13px]"><span className="font-medium">{who}</span> <span className="text-[#4A4E55]">({line.voice}):</span> {line.text}</li>;
}

export function LiveTtsSection({ socket, sessionId, getRoom, me }: { socket: Socket | null; sessionId: string; getRoom: () => Room | null; me: { id: string; name: string } }) {
  const { voices, available } = useVoices();
  const [voiceId, setVoiceId] = useState('');
  const [text, setText] = useState('');
  const { status, send, stop, log } = useLiveTts(socket, sessionId, getRoom);
  useEffect(() => { if (!voiceId && voices?.length) setVoiceId(voices[0].id); }, [voices, voiceId]);
  const busy = status.kind === 'sending';
  const submit = async () => { if (text.trim() && voiceId && (await send(text.trim(), voiceId))) setText(''); };
  return (
    <section aria-label="Say on stream" className="space-y-2">
      <h3 className="px-1 text-[13px] font-semibold">Say on stream</h3>
      {!available
        ? <p className="px-1 text-[13px] text-[#4A4E55]">AI voices are not set up on this server yet.</p>
        : (
          <form className="space-y-2 rounded-[20px] border-[1.5px] border-black bg-white p-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <label className="block text-[13px] font-medium" htmlFor="live-tts-voice">Voice</label>
            <select id="live-tts-voice" className={INPUT} value={voiceId} onChange={(e) => setVoiceId(e.currentTarget.value)}>
              {(voices ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <label className="flex items-baseline justify-between text-[13px] font-medium" htmlFor="live-tts-text">
              <span>Line</span><span className="tabular-nums text-[#4A4E55]">{text.length}/{MAX}</span>
            </label>
            <input id="live-tts-text" className={INPUT} maxLength={MAX} value={text} onChange={(e) => setText(e.currentTarget.value)} placeholder="Welcome back, everyone" autoComplete="off" />
            <div className="flex items-center gap-2">
              <button type="submit" className={BTN_PRIMARY_SM} disabled={busy || !text.trim() || !voiceId}>{busy ? 'Reading…' : 'Play on stream'}</button>
              {status.kind === 'playing' && <button type="button" className={BTN_SECONDARY} onClick={stop}>Stop</button>}
            </div>
            <p role="status" aria-live="polite" data-testid="live-tts-status" className={`text-[12px] ${status.kind === 'error' ? 'font-medium text-[#C42A14]' : 'text-[#4A4E55]'}`}>
              {status.kind === 'error' ? status.message : status.kind === 'playing' ? 'Playing on stream…' : 'Read by an AI voice. Blocked words are refused; every line is in the activity log.'}
            </p>
          </form>
        )}
      {log.length > 0 && <ul className={LIST_CARD} aria-label="Lines spoken" data-testid="live-tts-log">{log.map((l) => <LogLine key={`${l.at}-${l.by}`} line={l} me={me} />)}</ul>}
    </section>
  );
}
