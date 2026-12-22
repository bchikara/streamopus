/**
 * The lines of the disconnect confirm (components/tape/publish/ConnectedAccounts.tsx):
 * what stops working, named before the person decides, since a disconnect
 * cannot be undone (Stripe's and GitHub's destructive confirms list what goes).
 * Pure: pinned by lib/social/__checks__/disconnect-words.check.mjs.
 */

export interface DisconnectImpact { platform: string; scheduledPosts: number; drafts: number; autopilot: boolean; comments: number; alerts: boolean }

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const LIVE = new Set(['youtube', 'twitch']);
const COMMENTS = new Set(['youtube', 'instagram', 'facebook']);

export function disconnectLines(i: DisconnectImpact, platformName: string): string[] {
  const lines: string[] = [];
  if (i.scheduledPosts) lines.push(`${plural(i.scheduledPosts, 'scheduled post', 'scheduled posts')} to it ${i.scheduledPosts === 1 ? 'is' : 'are'} cancelled.`);
  if (i.autopilot) lines.push('Publisher autopilot stops posting to it.');
  if (i.drafts) lines.push(`${plural(i.drafts, 'Publisher draft', 'Publisher drafts')} waiting for approval ${i.drafts === 1 ? 'goes' : 'go'}.`);
  if (i.comments) lines.push(`${plural(i.comments, 'comment', 'comments')} in Publish > Comments ${i.comments === 1 ? 'is' : 'are'} deleted.`);
  else if (COMMENTS.has(i.platform)) lines.push('Replying to its comments from Cue stops.');
  if (LIVE.has(i.platform)) lines.push(`Going live on ${platformName} by signing in stops (a stream key still works).`);
  if (i.alerts) lines.push('Stream alerts from it stop.');
  lines.push('Results for its posts stop updating. Videos already posted stay on ' + platformName + '.');
  return lines;
}
