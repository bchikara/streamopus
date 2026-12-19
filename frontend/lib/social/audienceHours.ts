/**
 * Active hours on Publish > Audience, pure (no imports beyond types) so the
 * check runs it directly: Instagram's online followers per UTC hour as the
 * viewer's local hours, and the busiest three named in words.
 */

export interface HourShare { key: string; share: number }

/** A UTC hour ("0".."23") as the viewer's local hour, 0..23. */
export const localHour = (utcHour: number, offsetMin = new Date().getTimezoneOffset()): number => (((utcHour * 60 - offsetMin) / 60) % 24 + 24) % 24;

/** "6 pm" style label for a local hour (whole hours; a half-hour zone rounds down). */
export function hourLabel(h: number): string {
  const whole = Math.floor(h);
  const twelve = whole % 12 === 0 ? 12 : whole % 12;
  return `${twelve} ${whole < 12 ? 'am' : 'pm'}`;
}

/** Hours by local time 0..23 with their share; the busiest 3 named in words. */
export function localHours(hours: HourShare[], offsetMin?: number): { bars: Array<{ hour: number; share: number }>; busiest: number[] } {
  const bars = Array.from({ length: 24 }, (_, hour) => ({ hour, share: 0 }));
  for (const h of hours) {
    const n = Number(h.key);
    if (Number.isInteger(n) && n >= 0 && n < 24) bars[Math.floor(localHour(n, offsetMin))].share = h.share;
  }
  const busiest = [...bars].filter((b) => b.share > 0).sort((a, b) => b.share - a.share || a.hour - b.hour).slice(0, 3).map((b) => b.hour).sort((a, b) => a - b);
  return { bars, busiest };
}
