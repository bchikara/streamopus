import { ConnectorError, RECONNECT_MESSAGE, type Http } from './types';

/**
 * Posting to Slack through the incoming webhook the person picked a channel
 * for when connecting. Slack answers 200 "ok", or 4xx with a word for why
 * (no_service / channel_not_found / invalid_token when the app was removed).
 * Slack has no idempotency key for webhooks, so runAction.ts never repeats a
 * post whose outcome it lost (it asks the person to check Slack first).
 */

export interface RecapMessage { text: string; blocks: unknown[] }

const GONE = new Set(['no_service', 'no_team', 'team_disabled', 'invalid_token', 'channel_not_found', 'channel_is_archived', 'action_prohibited', 'posting_to_general_channel_denied']);

export async function postToWebhook(http: Http, webhookUrl: string, msg: RecapMessage): Promise<void> {
  if (!webhookUrl.startsWith('https://hooks.slack.com/')) throw new ConnectorError('reconnect', RECONNECT_MESSAGE);
  let res: Response;
  try {
    res = await http(webhookUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(msg) });
  } catch {
    throw new ConnectorError('transient', 'Slack did not answer. Try again in a moment.');
  }
  if (res.status === 200) return;
  const word = (await res.text().catch(() => '')).trim();
  if (res.status === 404 || res.status === 403 || res.status === 410 || GONE.has(word)) throw new ConnectorError('reconnect', 'Slack no longer takes posts for that channel. Reconnect Slack and pick a channel.', res.status);
  if (res.status === 429 || res.status >= 500) throw new ConnectorError('transient', 'Slack is busy. Try again in a moment.', res.status);
  throw new ConnectorError('fatal', word ? `Slack refused the post (${word.slice(0, 60)}).` : 'Slack refused the post.', res.status);
}

/** A link that opens the channel in Slack (Slack's documented app_redirect deep link). */
export function channelLink(teamId: string | undefined, channelId: string | undefined): string {
  if (!channelId) return 'https://slack.com/';
  const q = new URLSearchParams({ channel: channelId, ...(teamId ? { team: teamId } : {}) });
  return `https://slack.com/app_redirect?${q.toString()}`;
}
