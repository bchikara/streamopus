import { mapYouTubeChat } from '../alerts/sources/youtubeLiveChat';
import { mapTwitchEvent } from '../alerts/sources/twitchEventSub';
import type { RawAlert } from '../alerts/sources';
import type { ChatHighlight, HighlightKind } from './types';

/**
 * Paid and member events in the chat, for the highlight lane: YouTube Super
 * Chats, Super Stickers, new members, milestones and gifted memberships, and
 * Twitch Bits, subs and gifted subs. The amounts and names come from the
 * alert sources' own mapping (services/alerts/sources/youtubeLiveChat.ts
 * mapYouTubeChat, twitchEventSub.ts mapTwitchEvent), so the chat and the
 * Alerts card read an event the same way. The lane only shows them: nothing
 * here enters the alert queue, so an event is never counted twice (the Alerts
 * card hears the platform through its own sources).
 */

const YT_KIND: Record<string, HighlightKind> = {
  superChatEvent: 'superchat', superStickerEvent: 'supersticker', newSponsorEvent: 'member', memberMilestoneChatEvent: 'member', membershipGiftingEvent: 'gift',
};

/** "$5.00", or "5 USD" when the currency is not one Intl knows. */
export function money(amount: number | undefined, currency: string | undefined): string {
  if (amount === undefined || !Number.isFinite(amount)) return '';
  if (!currency) return String(amount);
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

function label(kind: HighlightKind, raw: RawAlert): string {
  switch (kind) {
    case 'superchat': return `Super Chat ${money(raw.amount, raw.currency)}`.trim();
    case 'supersticker': return `Super Sticker ${money(raw.amount, raw.currency)}`.trim();
    case 'bits': return `${raw.amount ?? 0} Bits`;
    case 'gift': return raw.message ?? 'Gifted';
    case 'member': return raw.amount && raw.amount > 1 ? `Member for ${raw.amount} months` : raw.message ?? 'New member';
    case 'sub': return raw.amount && raw.amount > 1 ? `Subscribed for ${raw.amount} months` : 'New subscriber';
    default: return '';
  }
}

const highlightOf = (kind: HighlightKind, raw: RawAlert): ChatHighlight => ({
  kind, label: label(kind, raw), ...(raw.amount !== undefined ? { amount: raw.amount } : {}), ...(raw.currency ? { currency: raw.currency } : {}),
});

/** A YouTube chat item that is a paid or member event: its highlight and the viewer's own words (if any). */
export function youtubeHighlight(item: unknown): { highlight: ChatHighlight; words: string } | null {
  const type = String((item as { snippet?: { type?: unknown } } | null)?.snippet?.type ?? '');
  const kind = YT_KIND[type];
  if (!kind) return null;
  const raw = mapYouTubeChat(item);
  if (!raw) return null;
  // Super Chat and milestone messages carry the viewer's words; the others only the event.
  const words = type === 'superChatEvent' || type === 'memberMilestoneChatEvent' ? raw.message ?? '' : '';
  return { highlight: highlightOf(kind, raw), words };
}

/** Bits on a Twitch chat line (the `bits` tag). */
export function twitchBits(tags: Record<string, string>, name: string, text: string): ChatHighlight | null {
  const bits = Number(tags.bits);
  if (!Number.isFinite(bits) || bits <= 0) return null;
  const raw = mapTwitchEvent('channel.cheer', { user_name: name, bits, message: text });
  return raw ? highlightOf('bits', raw) : null;
}

/**
 * A Twitch USERNOTICE (sub, resub, gifts). A gift to many arrives as one
 * submysterygift and then one subgift per person, each carrying the
 * community gift id: only the first counts, like EventSub's gift event.
 */
export function twitchNotice(tags: Record<string, string>, name: string, text: string): ChatHighlight | null {
  const id = tags['msg-id'];
  if (id === 'sub' || id === 'resub') {
    const raw = mapTwitchEvent('channel.subscription.message', { user_name: name, cumulative_months: Number(tags['msg-param-cumulative-months']) || 1, message: { text } });
    return raw ? highlightOf('sub', raw) : null;
  }
  if (id === 'submysterygift' || (id === 'subgift' && !tags['msg-param-community-gift-id'])) {
    const total = Number(tags['msg-param-mass-gift-count']) || 1;
    const raw = mapTwitchEvent('channel.subscription.gift', { user_name: name, total });
    return raw ? highlightOf('gift', raw) : null;
  }
  return null;
}
