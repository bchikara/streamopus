import type { SponsorTag } from '../../utils/payments/sponsorRules';

/**
 * The platforms' own paid-partnership switches for sponsored posts
 * (mon-sponsorship; the caption line itself is utils/payments/sponsorRules.ts
 * applySponsor). Pure: no database, no network.
 *
 * A post whose source a sponsor covers (`PublishSource.sponsor`) gets
 * `paidPartnership: true` in its platform fields when that platform's API has
 * a switch, set here on the server after the adapter checked the fields, so
 * the client can neither set nor clear it. Each adapter's upload sends it:
 * - YouTube: `paidProductPlacementDetails.hasPaidProductPlacement` on
 *   videos.insert (the part is named in `part=`), YouTube's "Includes paid
 *   promotion" box.
 * - TikTok: `post_info.brand_content_toggle` (paid partnership promoting a
 *   third party) on a direct post; `brand_organic_toggle` (the creator's own
 *   business) is always sent false, both are required by Direct Post. An
 *   inbox draft has no post_info, and an "Only me" post cannot be branded
 *   content (TikTok's content sharing guidelines): the person turns it on in
 *   TikTok, and the post says so.
 * - Instagram: `is_paid_partnership` on the media container (Content
 *   Publishing API, changelog 2026-04-22). Brand tags
 *   (`branded_content_sponsor_ids`) need the brand's Instagram user id, which a
 *   deal does not hold, so the label goes out without a named brand.
 * - Facebook Pages: branded content takes the brand's own Page id
 *   (`sponsor_id`), which a deal does not hold: the description line is the
 *   disclosure. LinkedIn and X have no such switch in their APIs.
 * None of this has run against a real platform yet (docs/OWNER_ACTIONS.md 3.27).
 */

export interface PaidPartnershipSupport {
  /** The API field, as the platform's docs name it; null when Cue cannot send one. */
  field: string | null;
  /** The switch applies only when this field has this value. */
  onlyWhen?: { key: string; value: string };
  /** ...and not when this one has this value. */
  notWhen?: { key: string; value: string };
  /** Told on the post when the switch does not apply. */
  note?: string;
  docs: string;
}

export const TIKTOK_BRANDED_NOTE = 'TikTok drafts and "Only me" posts cannot carry the Paid partnership label from Cue: turn on Content disclosure > Branded content in TikTok when you post it publicly.';

export const PAID_PARTNERSHIP: Readonly<Record<string, PaidPartnershipSupport>> = {
  youtube: { field: 'paidProductPlacementDetails.hasPaidProductPlacement', docs: 'https://developers.google.com/youtube/v3/docs/videos#paidProductPlacementDetails.hasPaidProductPlacement' },
  tiktok: {
    field: 'post_info.brand_content_toggle', onlyWhen: { key: 'mode', value: 'direct' }, notWhen: { key: 'privacy', value: 'SELF_ONLY' },
    note: TIKTOK_BRANDED_NOTE, docs: 'https://developers.tiktok.com/doc/content-posting-api-reference-direct-post',
  },
  instagram: { field: 'is_paid_partnership', docs: 'https://developers.facebook.com/documentation/instagram-platform/changelog (2026-04-22, Partnership Ads Label)' },
  facebook: { field: null, docs: 'Branded content on a Page needs the brand Page id (sponsor_id); the description line is the disclosure.' },
  linkedin: { field: null, docs: 'No paid-partnership field on /rest/posts; the commentary line is the disclosure.' },
  x: { field: null, docs: 'No paid-partnership field on POST /2/tweets; the text line is the disclosure.' },
};

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** True when the platform's switch applies to these (checked) fields. */
export function partnershipApplies(s: PaidPartnershipSupport | undefined, fields: unknown): boolean {
  if (!s?.field) return false;
  const f = rec(fields);
  if (s.onlyWhen && f[s.onlyWhen.key] !== s.onlyWhen.value) return false;
  return !(s.notWhen && f[s.notWhen.key] === s.notWhen.value);
}

/**
 * The checked post document with the switch on for a sponsored source, or off
 * (removed) for any other, plus a note when the platform cannot take it here.
 */
export function markSponsored(doc: Record<string, unknown>, platform: string, sponsor: SponsorTag | null | undefined): { doc: Record<string, unknown>; notes: string[] } {
  if (!doc[platform] || typeof doc[platform] !== 'object') return { doc, notes: [] };
  const fields = { ...rec(doc[platform]) };
  delete fields.paidPartnership;
  const support = PAID_PARTNERSHIP[platform];
  if (!sponsor) return { doc: { ...doc, [platform]: fields }, notes: [] };
  if (partnershipApplies(support, fields)) return { doc: { ...doc, [platform]: { ...fields, paidPartnership: true } }, notes: [] };
  return { doc: { ...doc, [platform]: fields }, notes: support?.field && support.note ? [support.note] : [] };
}
