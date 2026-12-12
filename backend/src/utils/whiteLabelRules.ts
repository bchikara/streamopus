import mongoose from 'mongoose';

/**
 * White label (adv-white-label), the rules only: what a workspace may store
 * as its white-label settings (`Workspace.settings.whiteLabel`) and how the
 * email sender name is cleaned. services/whiteLabel/ applies them.
 *
 * Patterns: Vimeo's and Wistia's player branding (hide the platform's logo,
 * show your own), Livestorm's "Remove Livestorm branding" on its top plan,
 * Riverside's custom branding: one switch, the look comes from the team's
 * brand kit, no second place to keep colours.
 */

export interface WhiteLabelSettings {
  on: boolean;
  /** The brand kit to use (one of the workspace's own); null = the workspace's default kit. */
  brandId: string | null;
  /** A picture from the workspace's own uploads (/api/setups/assets/<uuid>.png|webp|jpg); '' = the kit's logo. */
  favicon: string;
  /** The name emails to viewers come from ("Acme Live" <no-reply@...>); '' = the brand kit's name. */
  senderName: string;
}

export const WHITE_LABEL_OFF: WhiteLabelSettings = { on: false, brandId: null, favicon: '', senderName: '' };

export const FAVICON = /^\/api\/setups\/assets\/[0-9a-f-]{36}\.(png|webp|jpg)$/;

/**
 * A display name safe for a From header: no control characters, no quotes,
 * angle brackets, at signs or backslashes (so it can never smuggle an
 * address or a second header), single spaces, at most 60 characters.
 */
export function cleanSenderName(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f"<>@\\;,]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
}

/** The stored settings as read back (anything strange becomes the default). */
export function storedWhiteLabel(raw: unknown): WhiteLabelSettings {
  if (!raw || typeof raw !== 'object') return { ...WHITE_LABEL_OFF };
  const r = raw as Record<string, unknown>;
  return {
    on: r.on === true,
    brandId: typeof r.brandId === 'string' && mongoose.Types.ObjectId.isValid(r.brandId) ? r.brandId : null,
    favicon: typeof r.favicon === 'string' && FAVICON.test(r.favicon) ? r.favicon : '',
    senderName: cleanSenderName(r.senderName),
  };
}

export type PatchResult = { ok: true; value: WhiteLabelSettings } | { ok: false; message: string };

/** A change from the settings page applied to what is stored; each field optional. */
export function applyWhiteLabelPatch(cur: WhiteLabelSettings, body: unknown): PatchResult {
  if (!body || typeof body !== 'object') return { ok: false, message: 'Nothing to change.' };
  const b = body as Record<string, unknown>;
  const next = { ...cur };
  if ('on' in b) { if (typeof b.on !== 'boolean') return { ok: false, message: 'Say on or off.' }; next.on = b.on; }
  if ('brandId' in b) {
    if (b.brandId !== null && !(typeof b.brandId === 'string' && mongoose.Types.ObjectId.isValid(b.brandId))) return { ok: false, message: 'Pick one of your brand kits.' };
    next.brandId = b.brandId as string | null;
  }
  if ('favicon' in b) {
    if (b.favicon !== '' && !(typeof b.favicon === 'string' && FAVICON.test(b.favicon))) return { ok: false, message: 'Upload a PNG, WebP or JPEG picture for the icon.' };
    next.favicon = b.favicon as string;
  }
  if ('senderName' in b) {
    if (typeof b.senderName !== 'string' || b.senderName.length > 200) return { ok: false, message: 'Enter a sender name of up to 60 characters.' };
    next.senderName = cleanSenderName(b.senderName);
  }
  return { ok: true, value: next };
}
