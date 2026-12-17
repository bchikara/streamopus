import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { SCHEMA, scimError } from '../utils/scimRules';
import { SCIM_PAGE_MAX } from '../config/ssoLimits';
import { ScimFault } from '../services/scim/errors';
import { scimContext, type ScimCtx } from '../services/scim/tokens';
import { createUser, deleteUser, getUser, listUsers, patchUser, replaceUser } from '../services/scim/users';
import { getGroup, listGroups, patchGroup, replaceGroup } from '../services/scim/groups';

/**
 * SCIM 2.0 over REST (adv-sso), mounted at /scim/v2 (routes/scimRoutes.ts),
 * signed in by the workspace's SCIM token only:
 *   GET    /ServiceProviderConfig, /ResourceTypes, /Schemas
 *   GET    /Users?filter=userName eq "a@acme.com"&startIndex&count
 *   POST   /Users                     201
 *   GET|PUT|PATCH|DELETE /Users/:id   (DELETE 204; active=false deactivates)
 *   GET    /Groups[?filter=displayName eq "Cue Admins"], /Groups/:id
 *   PATCH|PUT /Groups/:id             members add/remove/replace
 * Answers are application/scim+json; errors are SCIM Error objects.
 */

const send = (res: Response, status: number, body: unknown): void => { res.status(status).type('application/scim+json').send(JSON.stringify(body)); };

type Handler = (ctx: ScimCtx, req: Request) => Promise<unknown>;

const scim = (what: string, handler: Handler, status = 200) => async (req: Request, res: Response): Promise<void> => {
  try {
    const out = await handler(scimContext(res), req);
    if (status === 204) { res.status(204).end(); return; }
    send(res, status, out);
  } catch (e) {
    if (e instanceof ScimFault) { send(res, e.status, scimError(e.status, e.message, e.scimType)); return; }
    logger.error(`SCIM ${what} failed`, e as Error);
    send(res, 500, scimError(500, 'Something went wrong on our side. Try again.'));
  }
};

const id = (req: Request): string => String(req.params.id ?? '');
const query = (req: Request): Record<string, unknown> => req.query as Record<string, unknown>;

export const getUsers = scim('list users', (ctx, req) => listUsers(ctx, query(req)));
export const postUser = scim('create user', (ctx, req) => createUser(ctx, req.body), 201);
export const getOneUser = scim('get user', (ctx, req) => getUser(ctx, id(req)));
export const putUser = scim('replace user', (ctx, req) => replaceUser(ctx, id(req), req.body));
export const patchOneUser = scim('patch user', (ctx, req) => patchUser(ctx, id(req), req.body));
export const deleteOneUser = scim('delete user', async (ctx, req) => { await deleteUser(ctx, id(req)); }, 204);
export const getGroups = scim('list groups', (ctx, req) => listGroups(ctx, query(req)));
export const getOneGroup = scim('get group', (ctx, req) => getGroup(ctx, id(req)));
export const patchOneGroup = scim('patch group', (ctx, req) => patchGroup(ctx, id(req), req.body));
export const putGroup = scim('replace group', (ctx, req) => replaceGroup(ctx, id(req), req.body));
export const refuseGroupChange = scim('group change', async () => { throw new ScimFault(403, 'Cue\'s role groups are fixed: link your groups to Cue Admins, Cue Editors or Cue Viewers.', 'mutability'); });

export const serviceProviderConfig = (_req: Request, res: Response): void => send(res, 200, {
  schemas: [SCHEMA.spConfig],
  documentationUri: 'https://cue.app/docs/scim',
  patch: { supported: true }, bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
  filter: { supported: true, maxResults: SCIM_PAGE_MAX }, changePassword: { supported: false }, sort: { supported: false }, etag: { supported: false },
  authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'The SCIM token from Settings > Single sign-on.', primary: true }],
});

export const resourceTypes = (_req: Request, res: Response): void => send(res, 200, {
  schemas: [SCHEMA.list], totalResults: 2, startIndex: 1, itemsPerPage: 2,
  Resources: [
    { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'User', name: 'User', endpoint: '/Users', schema: SCHEMA.user },
    { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'Group', name: 'Group', endpoint: '/Groups', schema: SCHEMA.group },
  ],
});

export const schemas = (_req: Request, res: Response): void => send(res, 200, {
  schemas: [SCHEMA.list], totalResults: 2, startIndex: 1, itemsPerPage: 2,
  Resources: [{ id: SCHEMA.user, name: 'User' }, { id: SCHEMA.group, name: 'Group' }],
});
