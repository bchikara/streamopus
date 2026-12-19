/**
 * Which speaker or headphones the call plays through. Voices play from
 * <audio> elements (video tiles are muted), so the choice is applied to
 * every audio and video element, and to ones that mount later (a guest who
 * joins after you picked). Only Chromium browsers can switch output
 * (HTMLMediaElement.setSinkId); elsewhere the picker is not offered and the
 * system output is used.
 */

type Sinkable = HTMLMediaElement & { setSinkId?: (id: string) => Promise<void>; sinkId?: string };

let current = 'default';
let observer: MutationObserver | null = null;

export const canPickSpeaker = (): boolean => typeof window !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

function apply(el: Element): void {
  const m = el as Sinkable;
  if (typeof m.setSinkId === 'function' && m.sinkId !== current) void m.setSinkId(current).catch(() => undefined);
}

export async function setSpeakerOutput(deviceId: string): Promise<void> {
  if (!canPickSpeaker()) return;
  current = deviceId;
  document.querySelectorAll('audio, video').forEach(apply);
  if (!observer) {
    observer = new MutationObserver((records) => {
      for (const r of records) r.addedNodes.forEach((n) => {
        if (!(n instanceof Element)) return;
        if (n.matches('audio, video')) apply(n);
        n.querySelectorAll?.('audio, video').forEach(apply);
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
}

/** Real outputs only: before permission browsers list blank entries. */
export async function listSpeakers(): Promise<MediaDeviceInfo[]> {
  if (!canPickSpeaker()) return [];
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput' && d.deviceId);
  } catch { return []; }
}
