import { hostFetch } from './api';

/**
 * The page editor's uploads: a cover picture or a speaker photo goes to the
 * host's own assets (backend POST /api/setups/assets), the only images a
 * branded page may show (backend utils/webinarPageRules.ts isOwnImage).
 */

export const PICTURE_TYPES = /^image\/(png|jpeg|webp)$/;
const MAX_BYTES = 8 * 1024 * 1024;

export async function uploadPicture(file: File): Promise<{ url: string } | { error: string }> {
  if (!PICTURE_TYPES.test(file.type)) return { error: 'Use a PNG, JPEG or WebP picture.' };
  if (file.size > MAX_BYTES) return { error: 'Use a picture under 8 MB.' };
  const form = new FormData();
  form.append('file', file);
  form.append('want', 'image');
  try {
    const r = await hostFetch('/api/setups/assets', { method: 'POST', body: form });
    const b = (await r.json().catch(() => ({}))) as { url?: unknown; message?: unknown };
    const url = typeof b.url === 'string' ? b.url : '';
    if (!r.ok || !/^\/api\/setups\/assets\/[0-9a-f-]{36}\.(png|jpg|webp)$/.test(url)) return { error: String(b.message ?? 'Could not upload the picture. Try again.') };
    return { url };
  } catch {
    return { error: 'Could not reach Cue. Try again.' };
  }
}

/** The player address the server will store for a YouTube or Vimeo link (backend coverVideoUrl), for the preview; '' otherwise. */
export function coverEmbed(raw: string): string {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return ''; }
  if (u.protocol !== 'https:') return '';
  const host = u.hostname.replace(/^www\.|^m\./, '');
  const yt = host === 'youtu.be' ? u.pathname.slice(1).split('/')[0]
    : host === 'youtube.com' || host === 'youtube-nocookie.com' ? (u.pathname === '/watch' ? u.searchParams.get('v') : /^\/(live|embed|shorts)\/([\w-]{11})/.exec(u.pathname)?.[2]) : null;
  if (yt && /^[\w-]{11}$/.test(yt)) return `https://www.youtube-nocookie.com/embed/${yt}`;
  const vm = host === 'vimeo.com' ? /^\/(\d{4,12})(\/|$)/.exec(u.pathname) : host === 'player.vimeo.com' ? /^\/video\/(\d{4,12})(\/|$)/.exec(u.pathname) : null;
  return vm ? `https://player.vimeo.com/video/${vm[1]}?dnt=1` : '';
}

/** "Spring launch 2027" -> "spring-launch-2027", the way the server will read it. */
export const slugify = (v: string): string => v.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 60);
