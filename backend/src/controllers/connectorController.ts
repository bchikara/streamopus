import type { Request, Response } from 'express';
import { auditInCurrent } from '../services/audit/auditLog';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { isConnectorTool, type ConnectorTool } from '../services/connectors/catalogue';
import { connectorConfig } from '../services/connectors/config';
import { recentLog } from '../services/connectors/audit';
import {
  disconnect, finishConnect, listTools, startConnect, targetsFor, teamsFor, ToolUnavailableError, updateConnection,
} from '../services/connectors/connections';
import { isConnectorError } from '../services/connectors/types';

/**
 * Meeting tools for the meeting agent (services/connectors/), per person.
 *
 * GET    /api/connectors                       -> {tools, log}
 * POST   /api/connectors/:tool/connect         {back?: 'settings' | 'meeting:<id>'} -> {url} (+ browser-binding cookie)
 * GET    /api/connectors/oauth/:tool/callback  the tool sends the browser back (no sign-in: state + cookie)
 * GET    /api/connectors/:tool/targets         -> {targets: [{id, name, group?}]} (Linear teams, Jira projects, Asana projects, Notion pages and databases)
 * GET    /api/connectors/linear/teams          -> {teams} (older name for Linear's targets)
 * PATCH  /api/connectors/:tool                 {targetId?, teamId?, autopilot?}
 * DELETE /api/connectors/:tool                 revoke at the tool, then forget
 *
 * A tool without OAuth keys answers 503 code 'not-set-up'; one Cue cannot act
 * in yet answers 503 code 'not-built'.
 */

const userIdOf = (req: Request): string => String(req.user?.userId);
const BIND_COOKIE = 'cue_tool_bind';
const BIND_PATH = '/api/connectors/oauth';

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof ToolUnavailableError) { res.status(503).json({ success: false, code: error.state, message: error.message }); return; }
  if (isConnectorError(error)) {
    const status = error.status === 400 || error.status === 404 ? error.status : error.kind === 'reconnect' ? 409 : 502;
    res.status(status).json({ success: false, code: error.kind === 'reconnect' ? 'reconnect' : undefined, message: error.message });
    return;
  }
  logger.error(`${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

function toolParam(req: Request, res: Response): ConnectorTool | null {
  const t = req.params.tool;
  if (isConnectorTool(t)) return t;
  res.status(404).json({ success: false, message: 'Unknown tool' });
  return null;
}

export const getTools = async (req: Request, res: Response): Promise<void> => {
  try {
    const [tools, log] = await Promise.all([listTools(userIdOf(req)), recentLog(userIdOf(req))]);
    res.json({ success: true, tools, log });
  } catch (error) { fail(res, error, 'load connected tools'); }
};

export const postConnect = async (req: Request, res: Response): Promise<void> => {
  const tool = toolParam(req, res);
  if (!tool) return;
  try {
    const back = (req.body as { back?: unknown } | undefined)?.back;
    const { url, bind } = await startConnect(userIdOf(req), tool, `${req.protocol}://${req.get('host') ?? ''}`, back);
    // Lax: the cookie must come back on the tool's top-level redirect to the API.
    res.cookie(BIND_COOKIE, bind, { httpOnly: true, secure: true, sameSite: env.NODE_ENV === 'production' ? 'lax' : 'none', maxAge: 10 * 60_000, path: BIND_PATH });
    res.json({ success: true, url });
  } catch (error) { fail(res, error, 'start connecting'); }
};

export const getCallback = async (req: Request, res: Response): Promise<void> => {
  const tool = toolParam(req, res);
  if (!tool) return;
  const front = connectorConfig().frontendUrl;
  const q = { code: typeof req.query.code === 'string' ? req.query.code : undefined, state: typeof req.query.state === 'string' ? req.query.state : undefined, error: typeof req.query.error === 'string' ? req.query.error : undefined };
  const bind = (req.cookies as Record<string, string> | undefined)?.[BIND_COOKIE];
  res.clearCookie(BIND_COOKIE, { path: BIND_PATH });
  const join = (back: string) => (back.includes('?') ? '&' : '?');
  try {
    const r = await finishConnect(tool, q, bind);
    const where = `${front}${r.back}${join(r.back)}tool=${tool}`;
    if (r.ok && r.userId) auditInCurrent(r.userId, 'connection.added', { kind: 'connection', id: tool, name: `${tool}: ${r.name}` });
    res.redirect(302, r.ok ? `${where}&connected=1&name=${encodeURIComponent(r.name)}` : `${where}&error=${encodeURIComponent(r.message)}`);
  } catch (error) {
    logger.error('Tool OAuth return failed', error as Error);
    res.redirect(302, `${front}/dashboard/settings?s=tools&tool=${tool}&error=${encodeURIComponent('The tool was not connected. Try again.')}`);
  }
};

export const getLinearTeams = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, teams: await teamsFor(userIdOf(req)) });
  } catch (error) { fail(res, error, 'load Linear teams'); }
};

export const getTargets = async (req: Request, res: Response): Promise<void> => {
  const tool = toolParam(req, res);
  if (!tool) return;
  try {
    const targets = await targetsFor(userIdOf(req), tool);
    res.json({ success: true, targets: targets.map((t) => ({ id: t.id, name: t.name, ...(t.group ? { group: t.group } : {}) })) });
  } catch (error) { fail(res, error, 'load where actions can go'); }
};

export const patchTool = async (req: Request, res: Response): Promise<void> => {
  const tool = toolParam(req, res);
  if (!tool) return;
  try {
    const b = (req.body ?? {}) as { targetId?: unknown; teamId?: unknown; autopilot?: unknown };
    if (!(await updateConnection(userIdOf(req), tool, b))) { res.status(404).json({ success: false, message: 'That tool is not connected.' }); return; }
    res.json({ success: true, tools: await listTools(userIdOf(req)) });
  } catch (error) { fail(res, error, 'change the tool'); }
};

export const deleteTool = async (req: Request, res: Response): Promise<void> => {
  const tool = toolParam(req, res);
  if (!tool) return;
  try {
    if (!(await disconnect(userIdOf(req), tool))) { res.status(404).json({ success: false, message: 'That tool is not connected.' }); return; }
    auditInCurrent(userIdOf(req), 'connection.removed', { kind: 'connection', id: tool, name: tool });
    res.json({ success: true });
  } catch (error) { fail(res, error, 'disconnect the tool'); }
};
