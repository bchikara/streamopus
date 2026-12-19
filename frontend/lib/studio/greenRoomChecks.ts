/**
 * The green room's judgement calls, kept pure so they can be checked
 * (lib/studio/__checks__/green-room.check.mjs). Evidence behind each rule is in
 * components/studio/greenroom/ReadinessList.tsx.
 */

export type MicKind = 'builtin' | 'cord' | 'capture' | 'dedicated';

/** Capture cards and HDMI grabbers list their console or camera audio as a "microphone" (Elgato 4K X, Cam Link, AVerMedia). */
const CAPTURE_MIC = /elgato|cam link|game capture|hd60|4k ?x|4k ?s|avermedia|live gamer|capture|hdmi|magewell|blackmagic|ultrastudio/i;
const BUILTIN_MIC = /built-?in|internal|macbook|imac|facetime|integrated|realtek|microphone array|webcam/i;
/** Headphone-cord, headset and Bluetooth earbud mics: thin sound (Bluetooth switches to call quality). */
const CORD_MIC = /external microphone|headset|hands-?free|airpods|buds|earpods|bluetooth/i;
const HEADPHONES_OUT = /headphone|airpods|headset|buds|earbud|earpods|bose|beats|jabra|sony wh|sony wf|sennheiser|hyperx|steelseries|razer|corsair|logitech g|astro/i;
const SPEAKERS_OUT = /speaker|display audio|hdmi|tv|monitor/i;

/** Strip Chrome's "Default - " prefix and the "(1234:abcd)" USB ids from a device label. */
export function deviceName(label: string | undefined): string {
  return (label ?? '').replace(/^(Default|Communications) - /i, '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim();
}

export function micKind(label: string | undefined): MicKind {
  const name = deviceName(label);
  if (CAPTURE_MIC.test(name)) return 'capture';
  if (CORD_MIC.test(name)) return 'cord';
  if (BUILTIN_MIC.test(name)) return 'builtin';
  return 'dedicated';
}

/** A better mic to suggest: the first dedicated one that is not the current mic. */
export function betterMic<T extends { deviceId: string; label: string }>(current: string, mics: T[]): T | null {
  const now = mics.find((m) => m.deviceId === current);
  if (!now || micKind(now.label) === 'dedicated') return null;
  return mics.find((m) => m.deviceId !== current && m.deviceId !== 'default' && m.deviceId !== 'communications' && micKind(m.label) === 'dedicated') ?? null;
}

/**
 * Are they wearing headphones? true/false from the output device's name when
 * the browser lists outputs (Chrome, Edge); null when it cannot tell (Safari,
 * Firefox), in which case the person is asked with one click.
 */
export function headphonesFromOutput(outputLabel: string | undefined, inputLabel?: string): boolean | null {
  const out = deviceName(outputLabel);
  if (out && HEADPHONES_OUT.test(out)) return true;
  if (inputLabel && /airpods|headset|buds|earpods/i.test(deviceName(inputLabel))) return true;
  if (out && SPEAKERS_OUT.test(out)) return false;
  return null; // a name that says neither (a generic or unknown device): ask once instead of warning
}

export type Uplink = 'good' | 'ok' | 'slow';

/** Riverside asks for 5 Mbps up; under 2 Mbps the live call drops quality (the local recording is unaffected). */
export function uplinkRating(mbps: number): Uplink {
  if (mbps >= 5) return 'good';
  if (mbps >= 2) return 'ok';
  return 'slow';
}
