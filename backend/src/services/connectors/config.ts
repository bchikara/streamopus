import { env } from '../../config/env';
import { TOOLS, type ConnectorTool } from './catalogue';
import { comingSoon } from '../../utils/comingSoon';

/**
 * Which tools this server can connect to. A built tool needs its OAuth app
 * keys (LINEAR_, SLACK_, JIRA_, ASANA_, NOTION_, GOOGLE_CALENDAR_ CLIENT_ID and
 * CLIENT_SECRET); without them every
 * connect answers 503 code 'not-set-up' and Settings shows one calm line.
 */

export interface ToolCreds { clientId: string; clientSecret: string }

export interface ConnectorConfig {
  creds: Partial<Record<ConnectorTool, ToolCreds>>;
  /** The API's public address, for redirect URIs (empty: taken from the request). */
  publicApiUrl: string;
  frontendUrl: string;
}

export function connectorConfig(): ConnectorConfig {
  return {
    creds: {
      linear: { clientId: env.LINEAR_CLIENT_ID, clientSecret: env.LINEAR_CLIENT_SECRET },
      slack: { clientId: env.SLACK_CLIENT_ID, clientSecret: env.SLACK_CLIENT_SECRET },
      jira: { clientId: env.JIRA_CLIENT_ID, clientSecret: env.JIRA_CLIENT_SECRET },
      asana: { clientId: env.ASANA_CLIENT_ID, clientSecret: env.ASANA_CLIENT_SECRET },
      notion: { clientId: env.NOTION_CLIENT_ID, clientSecret: env.NOTION_CLIENT_SECRET },
      'google-calendar': { clientId: env.GOOGLE_CALENDAR_CLIENT_ID, clientSecret: env.GOOGLE_CALENDAR_CLIENT_SECRET },
    },
    publicApiUrl: env.PUBLIC_API_URL.replace(/\/+$/, ''),
    frontendUrl: (env.FRONTEND_URL.split(',')[0] ?? '').trim().replace(/\/+$/, ''),
  };
}

/** 'blocked': the meeting's workspace does not allow this tool in meetings (utils/meetingPolicy.ts); set per meeting by agentState.ts, never by toolState. */
export type ToolState = 'ready' | 'not-set-up' | 'not-built' | 'blocked';

export function toolState(cfg: ConnectorConfig, tool: ConnectorTool): ToolState {
  if (!TOOLS[tool].built) return 'not-built';
  const c = cfg.creds[tool];
  return c?.clientId && c.clientSecret ? 'ready' : 'not-set-up';
}

export function credsOf(cfg: ConnectorConfig, tool: ConnectorTool): ToolCreds {
  return cfg.creds[tool] ?? { clientId: '', clientSecret: '' };
}

/** Creator-facing: no OAuth app for this tool in this deployment yet (operator detail stays in docs). */
export const notSetUpMessage = (tool: ConnectorTool): string => comingSoon(TOOLS[tool].name);
export const notBuiltMessage = (tool: ConnectorTool): string => `${TOOLS[tool].name} is not available yet.`;

export function redirectUri(cfg: ConnectorConfig, tool: ConnectorTool, requestBase: string): string {
  const base = cfg.publicApiUrl || requestBase.replace(/\/+$/, '');
  return `${base}/api/connectors/oauth/${tool}/callback`;
}
