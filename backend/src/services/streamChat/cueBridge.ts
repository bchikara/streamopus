import Webinar, { type IWebinar } from '../../models/Webinar';
import { logger } from '../../utils/logger';
import { audienceFeedConfigured, audienceSettingsOf } from '../audience/feed';
import { chatHistory, setHidden as setAudienceHidden } from '../audience/attendees';
import { pushHidden } from '../audience/push';
import type { CrewChatLine } from '../audience/push';
import { cueWireOf, type CueWire } from './platformDesigns';
import type { IncomingChat } from './types';
import { cueIncoming } from './cueEvents';

/**
 * The app side of the watch page chat in Stream chat (registry.ts holds the
 * hub side): whether a session's watch page chat exists, the lines already
 * written when a hub starts leading, and a hide made in Stream chat carried
 * to the watch page (the same stored line, models/AudienceMessage.ts).
 * Kept apart so the registry stays free of the audience models in checks.
 */

export async function cueWiring(sessionId: string): Promise<CueWire> {
  const w = await Webinar.findOne({ sessionId }).select('audience').lean<Pick<IWebinar, 'audience'>>();
  const settings = audienceSettingsOf(w);
  return cueWireOf({ feedConfigured: audienceFeedConfigured(), webinar: Boolean(w), audienceOn: settings.enabled, chatOn: settings.chat });
}

/** Watch page lines from the last BACKLOG_MS (the hub keeps an hour of clock), oldest first, with whether the crew hid them. */
const BACKLOG_MS = 55 * 60_000;
export async function cueBacklog(sessionId: string, now = Date.now()): Promise<Array<{ chat: IncomingChat; hidden: boolean }>> {
  const lines = (await chatHistory(sessionId, true)) as CrewChatLine[];
  return lines.filter((l) => now - l.at < BACKLOG_MS).map((l) => ({ chat: cueIncoming(l), hidden: l.hidden }));
}

/** Stream chat hid or showed a watch page line: the watch page follows. */
export async function hideOnWatchPage(sessionId: string, lineIdValue: string, hidden: boolean): Promise<void> {
  if (!(await setAudienceHidden(sessionId, lineIdValue, hidden))) return;
  // Loaded late: the socket server's module wires every socket handler, this one among them.
  const io = (await import('../socketService')).getIOSafe();
  if (io) pushHidden(io, sessionId, lineIdValue, hidden);
  else logger.warn('Watch page hide not pushed: no socket server', { sessionId });
}
