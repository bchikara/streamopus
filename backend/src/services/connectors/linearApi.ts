import { createHash } from 'crypto';
import { asRecord, asString, ConnectorError, jsonOf, type Http, type ToolProfile } from './types';

/**
 * Linear's GraphQL API (https://api.linear.app/graphql), the one place Cue
 * speaks GraphQL: it is Linear's only API. Cue's own API stays REST.
 *
 * Creating an issue is idempotent: Cue picks the issue's id itself (a UUID
 * derived from the action's row), so a retry after a lost answer either
 * creates that same issue or finds it already there, never a second one.
 */

export const LINEAR_API_URL = 'https://api.linear.app/graphql';

export interface LinearTeam { id: string; name: string; key: string }
export interface LinearIssue { id: string; identifier: string; url: string; title: string }

/** A UUID v4-shaped id that is the same every time for one action. */
export function issueIdFor(actionId: string): string {
  const b = createHash('sha256').update(`cue-agent-action:${actionId}`).digest().subarray(0, 16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

interface GqlErr { message: string; code: string }

function errorsOf(body: Record<string, unknown>): GqlErr[] {
  const list = Array.isArray(body.errors) ? body.errors : [];
  return list.map((e) => {
    const r = asRecord(e);
    return { message: asString(r.message), code: asString(asRecord(r.extensions).code) };
  });
}

async function gql(http: Http, token: string, query: string, variables: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await http(LINEAR_API_URL, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ query, variables }) });
  } catch {
    throw new ConnectorError('transient', 'Linear did not answer. Try again in a moment.');
  }
  const body = asRecord(await jsonOf(res));
  const errs = errorsOf(body);
  const authFail = res.status === 401 || errs.some((e) => e.code === 'AUTHENTICATION_ERROR');
  if (authFail) throw new ConnectorError('auth', 'Linear did not accept Cue’s access.', res.status);
  if (res.status === 429 || res.status >= 500 || errs.some((e) => e.code === 'RATELIMITED')) throw new ConnectorError('transient', 'Linear is busy. Try again in a moment.', res.status);
  if (errs.length || res.status !== 200) {
    const said = errs[0]?.message;
    throw new ConnectorError('fatal', said ? `Linear refused: ${said}` : 'Linear refused the request.', res.status);
  }
  return asRecord(body.data);
}

function teamsOf(data: Record<string, unknown>): LinearTeam[] {
  const nodes = asRecord(data.teams).nodes;
  return (Array.isArray(nodes) ? nodes : []).map((n) => {
    const r = asRecord(n);
    return { id: asString(r.id), name: asString(r.name), key: asString(r.key) };
  }).filter((t) => t.id);
}

/** Who connected, their workspace, and the first team as the default target. */
export async function linearProfile(http: Http, token: string): Promise<ToolProfile & { teams: LinearTeam[] }> {
  const data = await gql(http, token, 'query { viewer { id name } organization { name urlKey } teams(first: 50) { nodes { id name key } } }');
  const viewer = asRecord(data.viewer);
  const org = asRecord(data.organization);
  const teams = teamsOf(data);
  const id = asString(viewer.id);
  if (!id) throw new ConnectorError('fatal', 'Linear did not say who you are. Try connecting again.');
  const orgName = asString(org.name);
  return {
    externalId: id, accountName: orgName ? `${asString(viewer.name) || 'You'} (${orgName})` : asString(viewer.name) || 'Linear',
    target: teams[0] ? { id: teams[0].id, name: teams[0].name } : undefined, meta: { urlKey: asString(org.urlKey) || undefined }, teams,
  };
}

export async function linearTeams(http: Http, token: string): Promise<LinearTeam[]> {
  return teamsOf(await gql(http, token, 'query { teams(first: 50) { nodes { id name key } } }'));
}

function issueOf(v: unknown): LinearIssue | null {
  const r = asRecord(v);
  const id = asString(r.id);
  return id ? { id, identifier: asString(r.identifier), url: asString(r.url), title: asString(r.title) } : null;
}

const ISSUE_FIELDS = 'id identifier url title';

export async function findIssue(http: Http, token: string, id: string): Promise<LinearIssue | null> {
  try {
    return issueOf((await gql(http, token, `query($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} } }`, { id })).issue);
  } catch (error) {
    if (error instanceof ConnectorError && error.kind === 'fatal') return null;
    throw error;
  }
}

export interface IssueInput { id: string; teamId: string; title: string; description: string; dueDate?: string }

/** Creates the issue with Cue's id; if Linear refuses because it already exists, returns the existing one. */
export async function createIssue(http: Http, token: string, x: IssueInput): Promise<LinearIssue> {
  const input: Record<string, unknown> = { id: x.id, teamId: x.teamId, title: x.title, description: x.description };
  if (x.dueDate) input.dueDate = x.dueDate;
  try {
    const data = await gql(http, token, `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { ${ISSUE_FIELDS} } } }`, { input });
    const made = issueOf(asRecord(data.issueCreate).issue);
    if (made) return made;
    throw new ConnectorError('fatal', 'Linear did not make the issue.');
  } catch (error) {
    if (!(error instanceof ConnectorError) || error.kind !== 'fatal') throw error;
    const there = await findIssue(http, token, x.id);
    if (there) return there;
    throw error;
  }
}
