import { randomBytes, randomInt } from 'crypto';
import Registrant from '../../models/Registrant';
import { watchSecret } from '../../config/secrets';
import { hashWatchToken, newNonce, watchToken } from '../../utils/watchToken';
import { viewerName } from '../../utils/embedRules';
import { replayAccess, watchState, type WatchState } from '../../utils/webinarRules';
import { brandOf, hostNameOf, registerLinkOf, slotOf, webinarHome } from '../webinarService';
import { endedAtOf, isStreaming, openByToken, replayFile } from '../webinarWatch';
import { onAirIfEndedEarly } from '../sessionIdle';
import { audienceFeedConfigured, audienceSettingsOf } from '../audience/feed';
import type { Badge } from '../growth/profile';
import { badgeForHome } from '../whiteLabel/badge';
import { publicWhiteLabel, whiteLabelOfHome } from '../whiteLabel/whiteLabel';
import { publicBaseOf } from '../customDomains/resolve';
import { tipLinkFor } from '../money/creatorMoney';
import { playsNow, type OpenEmbed } from './embedStore';

/**
 * What the embed frame shows (stream-embed-player-chat). The public view
 * carries the event card only: title, host, time, state, brand accent and
 * the badge. A registration embed adds the registration page's address and
 * nothing that plays. A public one says it plays; the frame then makes an
 * embed viewer (a registrant with `source: 'embed'`, a chat name and a
 * placeholder address) and from there uses the watch routes and the audience
 * socket like any watch page, so the player, chat and its moderation (hide,
 * mute, capacity, rate limits) are the existing ones.
 */

export interface EmbedView {
  title: string; host: string; start: number; end: number; state: WatchState;
  accent: string; plays: boolean;
  /** Registration embeds: where to register (opened in a new tab). */
  registerUrl: string | null;
  /** Public embeds: the audience player and chat are on (else the live show plays on the platform the host named). */
  audience: { on: boolean; chat: boolean } | null;
  badge: Badge;
  /** White label: the name and icon shown instead of Cue's; null = Cue's look. */
  whiteLabel: { name: string; favicon: string; logo: string } | null;
  /** The host's tips page when open (the embed's Tip button). */
  money: { publicId: string; tips: boolean; members: boolean } | null;
}

export async function embedView(o: OpenEmbed, now = Date.now()): Promise<EmbedView> {
  const { w, session } = o;
  const slot = slotOf(session);
  const live = await isStreaming(String(session._id));
  const file = w.replay.enabled ? await replayFile(w, session) : null;
  const access = replayAccess({ endedAt: endedAtOf(session), expiresDays: w.replay.expiresDays, now });
  const wentOnAir = await onAirIfEndedEarly(session, slot.start, now);
  const state = watchState({ status: session.status, live, slotStart: slot.start, slotEnd: slot.end, now, wentOnAir, replayEnabled: w.replay.enabled, replayReady: Boolean(file), replayOpen: access.open });
  const plays = playsNow(o);
  const home = await webinarHome(session);
  const settings = audienceSettingsOf(w);
  return {
    title: session.name, host: await hostNameOf(w.userId), start: slot.start, end: slot.end, state,
    accent: (await brandOf(w, session)).accent, plays,
    registerUrl: plays ? null : registerLinkOf(w, await publicBaseOf(home)),
    audience: plays ? { on: audienceFeedConfigured() && settings.enabled, chat: settings.chat } : null,
    badge: await badgeForHome(home),
    whiteLabel: publicWhiteLabel(await whiteLabelOfHome(home)),
    money: plays ? await tipLinkFor(w.userId) : null,
  };
}

/** A new embed viewer of a public embed; returns their watch token (kept by the frame). */
export async function newEmbedViewer(o: OpenEmbed, name: unknown): Promise<{ token: string; name: string }> {
  const nonce = newNonce();
  const token = watchToken(watchSecret(), nonce);
  const shown = viewerName(name, randomInt(1000));
  await Registrant.create({
    webinarId: o.w._id, sessionId: o.session._id, userId: o.w.userId, source: 'embed',
    email: `embed-viewer-${randomBytes(6).toString('hex')}@embed.cue.invalid`, name: shown, answers: [],
    consentAt: new Date(), consentText: 'Embed viewer: a chat name only, no email.', nonce, tokenHash: hashWatchToken(token),
  });
  return { token, name: shown };
}

/** Renames an embed viewer (their chat name), only through their own token and only on this embed. */
export async function renameEmbedViewer(o: OpenEmbed, token: unknown, name: unknown): Promise<string | null> {
  const opened = await openByToken(token);
  if (!opened || opened.r.source !== 'embed' || String(opened.session._id) !== String(o.session._id)) return null;
  const shown = viewerName(name, randomInt(1000));
  await Registrant.updateOne({ _id: opened.r._id }, { $set: { name: shown } });
  return shown;
}
