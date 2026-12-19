import type { ConnectorTool } from './catalogue';
import type { ToolCreds } from './config';
import { asanaAuthUrl, asanaExchange, asanaProfile, asanaRefresh, asanaRevoke, asanaTargets } from './asanaApi';
import { calendarAuthUrl, calendarExchange, calendarProfile, calendarRefresh, calendarRevoke } from './googleCalendarApi';
import { jiraAuthUrl, jiraExchange, jiraProfile, jiraRefresh, jiraTargets } from './jiraApi';
import { linearProfile, linearTeams } from './linearApi';
import { notionAuthUrl, notionExchange, notionProfile, notionRefresh, notionRevoke, notionTargets } from './notionApi';
import { authUrl, exchangeCode, refreshLinear, revokeGrant, type AuthUrlInput, type ExchangeInput } from './oauth';
import type { Grant, Http, Target, ToolProfile } from './types';

/**
 * What each tool needs for connect, token refresh, revoke and the target
 * picker, in one table so connections.ts never branches on a tool's name.
 * A tool without `refresh` keeps its token until it stops working; without
 * `revoke` (Jira: Atlassian has no revoke endpoint for 3LO) disconnect only
 * forgets the tokens and Settings tells the person where to remove Cue.
 */

export interface StoredTokens { access: string; refresh?: string }

export interface Provider {
  pkce: boolean;
  authUrl(x: AuthUrlInput): string;
  exchange(http: Http, x: ExchangeInput): Promise<Grant>;
  profile(http: Http, g: Grant): Promise<ToolProfile>;
  refresh?(http: Http, creds: ToolCreds, refreshToken: string, now: number): Promise<Grant>;
  revoke?(http: Http, creds: ToolCreds, t: StoredTokens): Promise<boolean>;
  targets?(http: Http, token: string): Promise<Target[]>;
}

const slackProfile = (g: Grant): ToolProfile => {
  const team = g.team ?? { id: '', name: 'Slack' };
  return { externalId: team.id || 'slack', accountName: team.name, target: g.webhook ? { id: g.webhook.channelId, name: g.webhook.channel } : undefined, meta: { teamId: team.id } };
};

export const PROVIDERS: Record<ConnectorTool, Provider> = {
  linear: {
    pkce: true, authUrl: (x) => authUrl('linear', x), exchange: (h, x) => exchangeCode(h, 'linear', x),
    profile: async (h, g) => {
      const { teams: _teams, ...p } = await linearProfile(h, g.accessToken);
      return p;
    },
    refresh: (h, c, r, now) => refreshLinear(h, c, r, now),
    revoke: (h, _c, t) => revokeGrant(h, 'linear', t.refresh ?? t.access),
    targets: async (h, token) => (await linearTeams(h, token)).map((t) => ({ id: t.id, name: t.name })),
  },
  slack: {
    pkce: false, authUrl: (x) => authUrl('slack', x), exchange: (h, x) => exchangeCode(h, 'slack', x),
    profile: (_h, g) => Promise.resolve(slackProfile(g)),
    revoke: (h, _c, t) => revokeGrant(h, 'slack', t.access),
  },
  jira: { pkce: false, authUrl: jiraAuthUrl, exchange: jiraExchange, profile: jiraProfile, refresh: jiraRefresh, targets: jiraTargets },
  asana: {
    pkce: true, authUrl: asanaAuthUrl, exchange: asanaExchange, profile: asanaProfile, refresh: asanaRefresh, targets: asanaTargets,
    revoke: (h, c, t) => asanaRevoke(h, c, t.refresh ?? t.access),
  },
  notion: {
    pkce: false, authUrl: notionAuthUrl, exchange: notionExchange, profile: notionProfile, refresh: notionRefresh, targets: notionTargets,
    revoke: (h, c, t) => notionRevoke(h, c, t.access),
  },
  'google-calendar': {
    pkce: true, authUrl: calendarAuthUrl, exchange: calendarExchange, profile: calendarProfile, refresh: calendarRefresh,
    revoke: (h, _c, t) => calendarRevoke(h, t.refresh ?? t.access),
  },
};
