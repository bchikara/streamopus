/**
 * The small "Made with Cue" mark on trial clips (owner decision 2026-12-19:
 * trial exports and clips carry a small mark, paying removes it). Exports get
 * the end card after the last frame (services/export/endCard.ts); a clip is
 * too short for a card, so it gets a small label in the bottom left corner, as
 * CapCut and Opus Clip mark free clips: quiet white text with a thin outline,
 * three quarters opaque, inside the platforms' safe zone. One ASS file
 * burned with the captions in the same pass, so split screens carry it too.
 * Pure: checked by __checks__/clip-badge.check.ts.
 */

export const BADGE_TEXT = 'Made with Cue';

const two = (n: number) => String(n).padStart(2, '0');

/** ASS time, h:mm:ss.cc. */
export function assTime(sec: number): string {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360_000);
  const m = Math.floor((cs % 360_000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${two(m)}:${two(s)}.${two(cs % 100)}`;
}

/** The label's ASS file for a shape `width` x `height` and a clip `lengthSec` long. */
export function badgeAss(size: { width: number; height: number }, lengthSec: number): string {
  const fontSize = Math.max(16, Math.round(Math.min(size.width, size.height) * 0.032));
  const margin = Math.round(size.width * 0.06);
  // Bottom left, above the bottom safe zone on tall shapes (the name and caption sit there on TikTok, Reels and
  // Shorts) and clear of the like and share buttons on the right (utils/platformFormats.ts safeZone).
  const marginV = size.height > size.width ? Math.round(size.height * 0.23) : Math.round(size.height * 0.05);
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${size.width}`, `PlayResY: ${size.height}`,
    'WrapStyle: 2', 'ScaledBorderAndShadow: yes', 'YCbCr Matrix: TV.709', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Badge,Arial,${fontSize},&H40FFFFFF,&H40FFFFFF,&H60000000,&H00000000,1,0,0,0,100,100,0,0,1,${Math.max(1, Math.round(fontSize / 12))},0,1,${margin},${margin},${marginV},1`,
    '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 5,${assTime(0)},${assTime(Math.max(0.1, lengthSec))},Badge,,0,0,0,,${BADGE_TEXT}`,
    '',
  ].join('\n');
}
