'use client';

import type { Layer } from '@/lib/stage/scene';
import { embedSrc, parseEmbed, EMBED_LABEL } from '@/lib/stage/embed';
import { apiOrigin } from '@/lib/api-config';
import { PACK_ORIGIN } from '@/lib/packs/bridge';

/**
 * A `web` layer: a browser source (any https page) or a video/slides embed,
 * the same in the studio, the scene editor and the stream renderer (/egress).
 *
 * Embeds follow the show-pack rule (docs/THEME_PACKS.md 5.2): the frame's
 * address is never the stored text. The link is parsed again here against the
 * allowlist (lib/stage/embed.ts: YouTube, Vimeo, Twitch clips, Google Slides)
 * and Cue builds the player address from the id, so nothing else can load.
 * The frame is sandboxed without popups, forms, top navigation or downloads,
 * gets only autoplay and encrypted media, and never takes clicks (OBS browser
 * sources are not interactive on the program either).
 *
 * A browser source keeps `allow-same-origin` (Streamlabs and StreamElements
 * widgets need their own storage), which is only safe for someone else's
 * site: an address on Cue's own app, API or pack origin would be same-origin
 * with Cue and could lift its own sandbox, so it is never framed.
 */

const EMBED_SANDBOX = 'allow-scripts allow-same-origin allow-presentation';

/** True when a browser source's address may be framed: https, and not one of Cue's own origins. */
export function frameableUrl(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  const own = [typeof window === 'undefined' ? '' : window.location.origin, apiOrigin(), PACK_ORIGIN].filter(Boolean).map((o) => { try { return new URL(o).origin; } catch { return ''; } });
  return !own.includes(u.origin);
}

export function WebFrame({ layer, edit, placeholder }: { layer: Layer; edit: boolean; placeholder: (label: string) => React.ReactNode }) {
  const p = layer.props;
  const url = String(p.url ?? '');
  if (p.embed) {
    const e = parseEmbed(url);
    if (!e) return edit ? placeholder(`${layer.name}: paste a YouTube, Vimeo, Twitch clip or Google Slides link`) : null;
    const parent = typeof window === 'undefined' ? 'localhost' : window.location.hostname;
    return (
      <iframe
        key={`${e.provider}:${e.id}:${String(p.sound)}`} src={embedSrc(e, parent, Boolean(p.sound))} title={`${layer.name} (${EMBED_LABEL[e.provider]})`}
        sandbox={EMBED_SANDBOX} allow="autoplay; encrypted-media" referrerPolicy="strict-origin-when-cross-origin"
        scrolling="no" tabIndex={-1} className="h-full w-full border-0 bg-black" style={{ pointerEvents: 'none' }} data-embed={e.provider}
      />
    );
  }
  if (!url) return edit ? placeholder(`${layer.name}: paste ${p.widget ? 'its widget link' : 'an https address'}`) : null;
  if (!frameableUrl(url)) return edit ? placeholder(`${layer.name}: this address cannot be shown`) : null;
  return <iframe src={url} title={layer.name} scrolling="no" sandbox="allow-scripts allow-same-origin" className="h-full w-full border-0 bg-transparent" style={{ pointerEvents: edit ? 'none' : undefined }} />;
}
