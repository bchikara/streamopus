/**
 * Video and slide embeds as a scene source (a `web` layer with `embed`).
 * Twin of frontend lib/stage/embed.ts (frontend lib/stage/__checks__/
 * embed-source.check.mjs runs both on the same table). Only these hosts are
 * accepted, and a pasted link is reduced to the provider and the item's id:
 * the frame's address is always rebuilt by Cue from that id (YouTube's
 * privacy-enhanced player, Vimeo with dnt, Twitch's clip player, Google
 * Slides' embed), so no other page, path or query can reach the frame.
 */

export const EMBED_PROVIDERS = ['youtube', 'vimeo', 'twitch-clip', 'slides'] as const;
export type EmbedProvider = (typeof EMBED_PROVIDERS)[number];
export interface Embed { provider: EmbedProvider; id: string; hash?: string; published?: boolean }

const YT_ID = /^[\w-]{11}$/;
const VIMEO_ID = /^\d{1,12}$/;
const VIMEO_HASH = /^[0-9a-f]{6,20}$/;
const CLIP_SLUG = /^[\w-]{1,100}$/;
const SLIDES_ID = /^[\w-]{20,120}$/;

function hostOf(u: URL): string { return u.hostname.toLowerCase().replace(/^(www|m)\./, ''); }

function youtube(u: URL, host: string, parts: string[]): Embed | null {
  const id = host === 'youtu.be' ? parts[0]
    : parts[0] === 'watch' ? u.searchParams.get('v') ?? ''
      : ['embed', 'shorts', 'live', 'v'].includes(parts[0]) ? parts[1] ?? '' : '';
  return YT_ID.test(id) ? { provider: 'youtube', id } : null;
}

function vimeo(host: string, parts: string[]): Embed | null {
  const [id, hash] = host === 'player.vimeo.com' ? (parts[0] === 'video' ? [parts[1], undefined] : []) : parts;
  if (!id || !VIMEO_ID.test(id)) return null;
  return hash && VIMEO_HASH.test(hash) ? { provider: 'vimeo', id, hash } : { provider: 'vimeo', id };
}

function twitchClip(u: URL, host: string, parts: string[]): Embed | null {
  const slug = host === 'clips.twitch.tv' ? (parts[0] === 'embed' ? u.searchParams.get('clip') ?? '' : parts[0] ?? '')
    : parts[1] === 'clip' ? parts[2] ?? '' : '';
  return CLIP_SLUG.test(slug) ? { provider: 'twitch-clip', id: slug } : null;
}

function slides(parts: string[]): Embed | null {
  if (parts[0] !== 'presentation' || parts[1] !== 'd') return null;
  if (parts[2] === 'e') return SLIDES_ID.test(parts[3] ?? '') ? { provider: 'slides', id: parts[3], published: true } : null;
  return SLIDES_ID.test(parts[2] ?? '') ? { provider: 'slides', id: parts[2] } : null;
}

/** The embed a pasted https link names, or null when it is not one of the allowed hosts and shapes. */
export function parseEmbed(input: unknown): Embed | null {
  if (typeof input !== 'string' || input.length > 500) return null;
  let u: URL;
  try { u = new URL(input.trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  const host = hostOf(u);
  const parts = u.pathname.split('/').filter(Boolean);
  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'youtu.be') return youtube(u, host, parts);
  if (host === 'vimeo.com' || host === 'player.vimeo.com') return vimeo(host, parts);
  if (host === 'clips.twitch.tv' || host === 'twitch.tv') return twitchClip(u, host, parts);
  if (host === 'docs.google.com') return slides(parts);
  return null;
}

/** The player address Cue frames. `parent`: this page's host name (Twitch refuses to play without it). `sound`: start unmuted. */
export function embedSrc(e: Embed, parent: string, sound = false): string {
  const mute = sound ? '0' : '1';
  switch (e.provider) {
    case 'youtube': return `https://www.youtube-nocookie.com/embed/${e.id}?autoplay=1&mute=${mute}&controls=0&playsinline=1&rel=0&loop=1&playlist=${e.id}`;
    case 'vimeo': return `https://player.vimeo.com/video/${e.id}?autoplay=1&muted=${mute}&loop=1&dnt=1&controls=0${e.hash ? `&h=${e.hash}` : ''}`;
    case 'twitch-clip': return `https://clips.twitch.tv/embed?clip=${encodeURIComponent(e.id)}&parent=${encodeURIComponent(parent)}&autoplay=true&muted=${sound ? 'false' : 'true'}`;
    case 'slides': return `https://docs.google.com/presentation/d/${e.published ? `e/${e.id}` : e.id}/embed?start=true&loop=true&delayms=8000&rm=minimal`;
  }
}

/** Names shown in the editor. */
export const EMBED_LABEL: Record<EmbedProvider, string> = { youtube: 'YouTube', vimeo: 'Vimeo', 'twitch-clip': 'Twitch clip', slides: 'Google Slides' };
