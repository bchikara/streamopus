/**
 * The thumbnail designer's design and its plain-words notes (pure; the server
 * owns drawing and checks every field again: backend utils/thumbDesign.ts).
 */

export const ASPECTS = ['16:9', '9:16', '1:1'] as const;
export type Aspect = (typeof ASPECTS)[number];
export const LAYOUTS = ['bottom', 'panel', 'center', 'tag'] as const;
export type Layout = (typeof LAYOUTS)[number];
export type ThumbKind = 'take' | 'edit' | 'export' | 'episode' | 'clip';
export const THUMB_KINDS: readonly ThumbKind[] = ['take', 'edit', 'export', 'episode', 'clip'];
export const isThumbKind = (v: unknown): v is ThumbKind => typeof v === 'string' && (THUMB_KINDS as readonly string[]).includes(v);

export interface Design {
  aspect: Aspect;
  layout: Layout;
  t: number | null;
  focusX: number;
  focusY: number;
  title: string;
  caps: boolean;
  font: string;
  textColor: string;
  outline: boolean;
  accent: string;
  panel: string;
  logo: boolean;
}

export interface BrandLook { colors: { accent: string; background: string; text: string }; font: string; logo: string | null }

export interface ThumbInfo {
  kind: ThumbKind;
  id: string;
  name: string;
  aspect: Aspect;
  source: { startSec: number; endSec: number } | null;
  current: string | null;
  brand: BrandLook | null;
  ai: { available: boolean; ideas: string[] };
  episode: { embeds: boolean } | null;
  options: { fonts: string[]; sizes: Record<Aspect, { w: number; h: number }>; maxBytes: number };
}

export type Reason = 'sharp' | 'face' | 'exposed' | 'still' | 'talking';
export interface Candidate { t: number; score: number; reasons: Reason[] }

export interface PreviewInfo {
  warnings: Array<'contrast' | 'truncated' | 'no-title'>;
  contrast: { ratio: number; outlineRatio: number | null; ok: boolean };
  fontPx: number;
  lines: number;
  width: number;
  height: number;
}

export const LAYOUT_LABEL: Record<Layout, { name: string; hint: string }> = {
  bottom: { name: 'Bottom', hint: 'Full frame, title over a dark fade' },
  panel: { name: 'Panel', hint: 'Brand colour panel beside the frame' },
  center: { name: 'Center', hint: 'Dimmed frame, big centred title' },
  tag: { name: 'Label', hint: 'Title on accent labels in the corner' },
};

export const ASPECT_LABEL: Record<Aspect, string> = { '16:9': 'YouTube 16:9', '9:16': 'Shorts 9:16', '1:1': 'Square 1:1' };

export const KIND_LABEL: Record<ThumbKind, string> = { take: 'take', edit: 'edit', export: 'export', episode: 'episode', clip: 'clip' };

const REASON_LABEL: Record<Reason, string> = { sharp: 'Sharp', face: 'Face in view', exposed: 'Well lit', still: 'Steady', talking: 'Mid sentence' };
export const reasonText = (r: readonly Reason[]): string => r.map((x) => REASON_LABEL[x]).join(' · ');

/** The design a target starts with: its name as the title, the best frame, the brand kit's colours and heading font. */
export function startDesign(info: ThumbInfo, firstFrame: number | null): Design {
  const b = info.brand;
  return {
    aspect: info.aspect, layout: info.kind === 'episode' && firstFrame === null ? 'panel' : 'bottom',
    t: firstFrame, focusX: 0.5, focusY: 0.4, title: info.name.slice(0, 90), caps: false,
    font: b?.font ?? 'Inter', textColor: '#FFFFFF', outline: true,
    accent: b?.colors.accent ?? '#C7F000', panel: b?.colors.background ?? '#121316', logo: Boolean(b?.logo),
  };
}

/** One calm line for each note the preview came back with. */
export function warningText(p: PreviewInfo | null): string[] {
  if (!p) return [];
  const out: string[] = [];
  if (p.warnings.includes('contrast')) out.push(`The title may be hard to read here (contrast ${p.contrast.ratio}:1, aim for 3:1). Turn on the outline, pick another colour or another frame.`);
  if (p.warnings.includes('truncated')) out.push('The title is too long for two lines and was shortened. Try fewer words.');
  return out;
}

/** 0:00 or 1:02:03. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/** Bytes as "1.4 MB" or "830 KB". */
export const sizeText = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
