import type { ToolCreds } from './config';
import { postJson, standardGrant, tokenFailure, type AuthUrlInput, type ExchangeInput } from './oauth';
import { callApi, ok, refused } from './restCall';
import { asRecord, asString, type Grant, type Http, type Target, type ToolProfile } from './types';

/**
 * Notion as a public integration (OAuth). The person picks which pages and
 * databases Cue may see on Notion's own page while connecting; Cue sees
 * nothing else (to add more: Reconnect, or "Connections" on the page in
 * Notion). Token: POST /v1/oauth/token with HTTP Basic client credentials;
 * the answer carries the bot id (who Cue is inside that workspace). A refresh
 * token is used when Notion hands one over. Revoke: POST /v1/oauth/revoke.
 * API version pinned to 2022-06-28 (databases as parents).
 *
 * Writing: on a page, the recap is appended as blocks; in a database, it is a
 * new row (page) with the recap as its content. The first block is a heading
 * linked to the meeting with `#cue-<ref>` on the link (ref fixed per action
 * row), so a retry can find what an earlier attempt added (runners.ts).
 *
 * OWNER-CONFIRM (not run against Notion yet): the revoke endpoint, whether
 * token answers carry refresh tokens for new integrations, and `created_by`
 * on database query results being the integration's bot.
 */

export const NOTION_AUTH_URL = 'https://api.notion.com/v1/oauth/authorize';
export const NOTION_TOKEN_URL = 'https://api.notion.com/v1/oauth/token';
export const NOTION_REVOKE_URL = 'https://api.notion.com/v1/oauth/revoke';
export const NOTION_API = 'https://api.notion.com/v1';
export const NOTION_VERSION = '2022-06-28';
const V = { 'notion-version': NOTION_VERSION };
/** How many pages of a page's blocks (100 each) a lookup reads before saying "could not check". */
export const SCAN_PAGES = 10;

export function notionAuthUrl(x: AuthUrlInput): string {
  const q = new URLSearchParams({ client_id: x.creds.clientId, response_type: 'code', owner: 'user', redirect_uri: x.redirectUri, state: x.state });
  return `${NOTION_AUTH_URL}?${q.toString()}`;
}

function notionGrant(body: Record<string, unknown>, now: number): Grant {
  const g = standardGrant(body, now, [], 'Notion');
  const owner = asRecord(asRecord(body.owner).user);
  return {
    ...g, scopes: ['insert_content', 'read_content'],
    extra: { botId: asString(body.bot_id), workspaceId: asString(body.workspace_id), workspaceName: asString(body.workspace_name) || 'Notion', ownerId: asString(owner.id), ownerName: asString(owner.name) },
  };
}

export async function notionExchange(http: Http, x: ExchangeInput): Promise<Grant> {
  const r = await postJson(http, NOTION_TOKEN_URL, { grant_type: 'authorization_code', code: x.code, redirect_uri: x.redirectUri }, x.creds);
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
  return notionGrant(r.body, x.now ?? Date.now());
}

export async function notionRefresh(http: Http, creds: ToolCreds, refreshToken: string, now = Date.now()): Promise<Grant> {
  const r = await postJson(http, NOTION_TOKEN_URL, { grant_type: 'refresh_token', refresh_token: refreshToken }, creds);
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
  const g = notionGrant(r.body, now);
  return { ...g, refreshToken: g.refreshToken ?? refreshToken };
}

export async function notionRevoke(http: Http, creds: ToolCreds, token: string): Promise<boolean> {
  try {
    return (await postJson(http, NOTION_REVOKE_URL, { token }, creds)).status === 200;
  } catch {
    return false;
  }
}

const plain = (rich: unknown): string => (Array.isArray(rich) ? rich.map((t) => asString(asRecord(t).plain_text)).join('') : '');

function titleOf(o: Record<string, unknown>): string {
  if (asString(o.object) === 'database') return plain(o.title) || 'Untitled database';
  const props = Object.values(asRecord(o.properties)).map(asRecord);
  return plain(props.find((p) => p.type === 'title')?.title) || 'Untitled page';
}

/** Pages and databases the person shared with Cue (Notion's search over what the integration can see). */
export async function notionTargets(http: Http, token: string): Promise<Target[]> {
  const r = await callApi(http, 'Notion', `${NOTION_API}/search`, { token, method: 'POST', headers: V, body: { page_size: 100, sort: { direction: 'descending', timestamp: 'last_edited_time' } } });
  if (!ok(r.status)) throw refused('Notion', r.status, asString(r.body.message));
  const results = Array.isArray(r.body.results) ? r.body.results : [];
  return results.map(asRecord).filter((o) => o.archived !== true && (o.object === 'page' || o.object === 'database')).map((o) => {
    const kind = o.object === 'database' ? 'database' : 'page';
    return { id: `${kind}:${asString(o.id)}`, name: titleOf(o), group: kind === 'database' ? 'Databases' : 'Pages', meta: { targetKind: kind } };
  });
}

export async function notionProfile(http: Http, g: Grant): Promise<ToolProfile> {
  const x = g.extra ?? {};
  const first = (await notionTargets(http, g.accessToken).catch(() => []))[0];
  return {
    externalId: x.botId || x.workspaceId || 'notion', accountName: x.ownerName ? `${x.ownerName} (${x.workspaceName})` : x.workspaceName || 'Notion',
    target: first ? { id: first.id, name: first.name } : undefined, meta: { botId: x.botId, ...(first?.meta ?? {}) },
  };
}

export const notionUrl = (id: string): string => `https://www.notion.so/${id.replace(/-/g, '')}`;

const hasMarker = (block: Record<string, unknown>, marker: string): boolean => {
  const body = asRecord(block[asString(block.type)]);
  return Array.isArray(body.rich_text) && body.rich_text.some((t) => asString(asRecord(asRecord(asRecord(t).text).link).url).endsWith(marker));
};

/** Whether the page already has Cue's recap for this action. `complete` false: the page is too long to check to the end. */
export async function findOnPage(http: Http, token: string, pageId: string, marker: string): Promise<{ found: boolean; complete: boolean }> {
  let cursor = '';
  for (let i = 0; i < SCAN_PAGES; i++) {
    const r = await callApi(http, 'Notion', `${NOTION_API}/blocks/${encodeURIComponent(pageId)}/children?page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ''}`, { token, headers: V });
    if (!ok(r.status)) throw refused('Notion', r.status, asString(r.body.message));
    const blocks = (Array.isArray(r.body.results) ? r.body.results : []).map(asRecord);
    if (blocks.some((b) => hasMarker(b, marker))) return { found: true, complete: true };
    if (r.body.has_more !== true) return { found: false, complete: true };
    cursor = asString(r.body.next_cursor);
  }
  return { found: false, complete: false };
}

export async function appendToPage(http: Http, token: string, pageId: string, blocks: unknown[]): Promise<{ url: string }> {
  const r = await callApi(http, 'Notion', `${NOTION_API}/blocks/${encodeURIComponent(pageId)}/children`, { token, method: 'PATCH', headers: V, body: { children: blocks.slice(0, 100) } });
  if (!ok(r.status)) throw refused('Notion', r.status, asString(r.body.message));
  return { url: notionUrl(pageId) };
}

async function titleProperty(http: Http, token: string, dbId: string): Promise<string> {
  const r = await callApi(http, 'Notion', `${NOTION_API}/databases/${encodeURIComponent(dbId)}`, { token, headers: V });
  if (!ok(r.status)) throw refused('Notion', r.status, asString(r.body.message));
  const entry = Object.entries(asRecord(r.body.properties)).find(([, v]) => asRecord(v).type === 'title');
  return entry ? entry[0] : 'Name';
}

/** A row Cue (its bot) made in the database with this title since `since`; null when there is none. */
export async function findInDatabase(http: Http, token: string, dbId: string, title: string, since: Date, botId: string): Promise<{ url: string } | null> {
  const prop = await titleProperty(http, token, dbId);
  const filter = { and: [{ property: prop, title: { equals: title } }, { timestamp: 'created_time', created_time: { on_or_after: since.toISOString() } }] };
  const r = await callApi(http, 'Notion', `${NOTION_API}/databases/${encodeURIComponent(dbId)}/query`, { token, method: 'POST', headers: V, body: { filter, page_size: 10 } });
  if (!ok(r.status)) throw refused('Notion', r.status, asString(r.body.message));
  const hit = (Array.isArray(r.body.results) ? r.body.results : []).map(asRecord).find((p) => !botId || asString(asRecord(p.created_by).id) === botId);
  return hit ? { url: asString(hit.url) || notionUrl(asString(hit.id)) } : null;
}

export async function createRow(http: Http, token: string, dbId: string, title: string, blocks: unknown[]): Promise<{ url: string }> {
  const prop = await titleProperty(http, token, dbId);
  const body = { parent: { database_id: dbId }, properties: { [prop]: { title: [{ type: 'text', text: { content: title.slice(0, 2000) } }] } }, children: blocks.slice(0, 100) };
  const r = await callApi(http, 'Notion', `${NOTION_API}/pages`, { token, method: 'POST', headers: V, body });
  if (!ok(r.status)) throw refused('Notion', r.status, asString(r.body.message));
  return { url: asString(r.body.url) || notionUrl(asString(r.body.id)) };
}
