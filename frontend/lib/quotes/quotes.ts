import { api } from '@/lib/api';

/**
 * Quote cards over REST (/api/quotes, backend controllers/quoteController and
 * quoteCardController). The card itself is always drawn by the server (the
 * preview is the same ffmpeg render as the saved PNG, at half size), so the
 * browser only holds the choices. Shapes mirror backend utils/quoteCard.ts.
 */

export const QUOTE_SIZES = {
  square: { width: 1080, height: 1080, label: 'Square', hint: '1080 x 1080, feeds' },
  portrait: { width: 1080, height: 1350, label: 'Portrait', hint: '1080 x 1350, Instagram' },
  story: { width: 1080, height: 1920, label: 'Story', hint: '1080 x 1920, Stories and Reels' },
  wide: { width: 1200, height: 675, label: 'Wide', hint: '1200 x 675, X and LinkedIn' },
} as const;
export type QuoteSize = keyof typeof QUOTE_SIZES;
export const QUOTE_SIZE_IDS = Object.keys(QUOTE_SIZES) as QuoteSize[];

export const QUOTE_LAYOUTS = ['classic', 'centered', 'split', 'poster'] as const;
export type QuoteLayout = (typeof QUOTE_LAYOUTS)[number];
export const LAYOUT_LABELS: Readonly<Record<QuoteLayout, string>> = { classic: 'Classic', centered: 'Centred', split: 'Split', poster: 'Poster' };

export type QuotePicture = 'none' | 'speaker' | 'cover';
/** Brand kit fonts (backend utils/brandSchema FONTS). */
export const QUOTE_FONTS = ['Inter', 'Manrope', 'Space Grotesk', 'Poppins', 'Montserrat', 'Oswald', 'Bebas Neue', 'Playfair Display', 'DM Serif Display', 'Merriweather'] as const;

export interface QuoteStyle {
  layout: QuoteLayout; size: QuoteSize; picture: QuotePicture;
  background: string; text: string; accent: string; font: string; logo: boolean;
}

export interface QuoteSuggestion { index: number; startSec: number; endSec: number; spoken: string; text: string; speaker: string; score: number; reasons: string[] }
export interface QuoteSentence { index: number; startSec: number; endSec: number; text: string; speaker: string; words: number }
export type QuoteAi = { state: 'ready' } | { state: 'not-set-up'; message: string };

export interface QuoteDefaults {
  style: QuoteStyle; show: string; cover: boolean; logo: boolean;
  brand: { background: string; accent: string; text: string; font: string } | null;
}

export interface QuoteSuggest {
  suggestions: QuoteSuggestion[]; sentences: QuoteSentence[]; transcript: boolean;
  defaults: QuoteDefaults; photos: Record<string, boolean>; hasSound: boolean; ai: QuoteAi;
}

export interface QuoteCardView {
  id: string; recordingId: string; startSec: number; endSec: number;
  text: string; spoken: string; speaker: string; show: string; style: QuoteStyle;
  png: { width: number; height: number; size: number; upToDate: boolean } | null;
  video: { status: 'none' | 'rendering' | 'ready' | 'error'; progress: number | null; upToDate: boolean; error: string | null };
  createdAt: string;
}

export interface QuoteDraft { recordingId: string; startSec: number; endSec: number; text: string; speaker: string; show: string; style: QuoteStyle }

type Reply = { success?: boolean; message?: string } & Record<string, unknown>;

export async function loadSuggestions(recordingId: string): Promise<QuoteSuggest | string> {
  const r = (await api.get(`/api/quotes/suggest?recordingId=${encodeURIComponent(recordingId)}`)) as Reply;
  if (!r.success || !Array.isArray(r.suggestions)) return r.message ?? 'Could not look for quotes. Try again.';
  return r as unknown as QuoteSuggest;
}

/** The suggestions ordered by AI, or the calm reason it cannot (not set up). */
export async function aiRank(recordingId: string): Promise<QuoteSuggestion[] | string> {
  const r = (await api.post('/api/quotes/ai-rank', { recordingId })) as Reply;
  if (!r.success || !Array.isArray(r.suggestions)) return r.message ?? 'AI ranking is not available right now.';
  return r.suggestions as QuoteSuggestion[];
}

export async function previewCard(d: QuoteDraft): Promise<{ image: string } | { busy: true } | string> {
  const r = (await api.post('/api/quotes/preview', d)) as Reply & { status?: number };
  if (r.status === 429) return { busy: true };
  if (!r.success || typeof r.image !== 'string') return r.message ?? 'Could not draw the card.';
  return { image: r.image };
}

export async function listCards(recordingIds: string[]): Promise<QuoteCardView[] | string> {
  if (!recordingIds.length) return [];
  const r = (await api.get(`/api/quotes?recordingIds=${recordingIds.map(encodeURIComponent).join(',')}`)) as Reply;
  if (!r.success || !Array.isArray(r.cards)) return r.message ?? 'Could not load the quote cards.';
  return r.cards as QuoteCardView[];
}

const card = (r: Reply): QuoteCardView | string => (r.success && r.card ? (r.card as QuoteCardView) : r.message ?? 'Something went wrong. Try again.');

export async function saveCard(d: QuoteDraft, id?: string): Promise<QuoteCardView | string> {
  const { recordingId, startSec, endSec, ...look } = d;
  return card((id ? await api.patch(`/api/quotes/${id}`, look) : await api.post('/api/quotes', { recordingId, startSec, endSec, ...look })) as Reply);
}

export const getCard = async (id: string): Promise<QuoteCardView | string> => card((await api.get(`/api/quotes/${id}`)) as Reply);
export const makeVideo = async (id: string): Promise<QuoteCardView | string> => card((await api.post(`/api/quotes/${id}/video`, {})) as Reply);
export const deleteCard = async (id: string): Promise<boolean> => Boolean((await api.delete(`/api/quotes/${id}`)).success);

/** A short-lived link to the PNG or video; `inline` shows it on the page instead of saving it. */
export async function fileLink(id: string, kind: 'png' | 'mp4', inline = false): Promise<string | null> {
  const r = (await api.get(`/api/quotes/${id}/download?kind=${kind}${inline ? '&inline=1' : ''}`)) as Reply;
  return r.success && typeof r.url === 'string' ? r.url : null;
}

export const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
