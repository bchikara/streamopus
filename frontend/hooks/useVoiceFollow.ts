'use client';

import { useEffect, useRef, useState } from 'react';
import { logger } from '@/lib/logger';

/**
 * "Follow my voice" for the teleprompter: the browser's speech recognition
 * hears what you say and the prompter moves to that point in the script.
 *
 * Reviews of voice-following prompters (PromptSmart, BIGVU) complain that it
 * "skips forward", "freezes", or "jumps and you lose your place". So this only
 * ever looks a short way ahead of where you are, never goes back more than a
 * few words, needs two spoken words to agree before moving, and the reader can
 * always scroll by hand. Chrome and Edge only; Chrome sends the audio to its
 * speech service, which the UI says before it is switched on.
 */

interface SpeechAlternative { transcript: string }
interface SpeechResult { 0: SpeechAlternative; isFinal: boolean }
interface SpeechEvent { resultIndex: number; results: ArrayLike<SpeechResult> }
interface Recognition {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((e: SpeechEvent) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start: () => void; stop: () => void;
}
type RecognitionCtor = new () => Recognition;

const LOOK_AHEAD = 40;
const LOOK_BACK = 3;

export const normalise = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

function speechCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const voiceFollowSupported = () => speechCtor() !== null;

/** Where the spoken words best line up with the script, near `at`; null when unsure. */
export function matchPosition(script: string[], spoken: string[], at: number): number | null {
  const tail = spoken.slice(-6);
  if (tail.length === 0) return null;
  let best: { pos: number; score: number } | null = null;
  const from = Math.max(0, at - LOOK_BACK);
  const to = Math.min(script.length - 1, at + LOOK_AHEAD);
  for (let end = from; end <= to; end++) {
    let score = 0;
    for (let k = 1; k <= tail.length && end - k + 1 >= 0; k++) {
      if (script[end - k + 1] === tail[tail.length - k]) score++;
      else if (k === 1) break;
    }
    // Ties go to the nearer position, so a repeated word never drags you ahead.
    if (score > 0 && (!best || score > best.score)) best = { pos: end, score };
  }
  if (!best) return null;
  const longWord = (script[best.pos] ?? '').length >= 5;
  return best.score >= 2 || (best.score === 1 && longWord && best.pos - at <= 4) ? best.pos : null;
}

export function useVoiceFollow(enabled: boolean, words: string[], onPosition: (index: number) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const at = useRef(0);
  const wordsRef = useRef(words);
  wordsRef.current = words;
  const onPos = useRef(onPosition);
  onPos.current = onPosition;

  useEffect(() => {
    const Ctor = speechCtor();
    if (!enabled || !Ctor) { setListening(false); return; }
    let stopped = false;
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || 'en-US';
    rec.onresult = (e) => {
      let heard = '';
      for (let i = e.resultIndex; i < e.results.length; i++) heard += ` ${e.results[i][0].transcript}`;
      const spoken = heard.split(/\s+/).map(normalise).filter(Boolean);
      const pos = matchPosition(wordsRef.current, spoken, at.current);
      if (pos !== null && pos !== at.current) { at.current = pos; onPos.current(pos); }
    };
    // Chrome ends recognition after a pause; keep listening while it is on.
    rec.onend = () => { if (!stopped) { try { rec.start(); } catch { /* already running */ } } else setListening(false); };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { stopped = true; setError('The browser blocked speech recognition.'); }
      else if (e.error !== 'no-speech' && e.error !== 'aborted') logger.warn('Voice follow error', { error: e.error });
    };
    try { rec.start(); setListening(true); setError(null); } catch (err) { logger.warn('Voice follow could not start', err); }
    return () => { stopped = true; try { rec.stop(); } catch { /* not running */ } };
  }, [enabled]);

  /** The reader scrolled or restarted: follow from there. */
  const syncTo = (index: number) => { at.current = index; };
  return { listening, error, syncTo };
}
