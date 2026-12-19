import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { SCIM_MAX_BODY } from '../config/ssoLimits';
import { requestOrigin } from '../middleware/requestOrigin';
import { scimAuth } from '../services/scim/tokens';
import { scimError } from '../utils/scimRules';
import {
  deleteOneUser, getGroups, getOneGroup, getOneUser, getUsers, patchOneGroup, patchOneUser, postUser, putGroup, putUser,
  refuseGroupChange, resourceTypes, schemas, serviceProviderConfig,
} from '../controllers/scimController';

/**
 * /scim/v2 (adv-sso, controllers/scimController.ts). Mounted in server.ts
 * before the app's own body parser and cookies: SCIM bodies are
 * application/scim+json, and a request is signed in by the workspace's SCIM
 * bearer token only (services/scim/tokens.ts scimAuth, which also limits per
 * token and per address for wrong tokens).
 */
const router = Router();

router.use(requestOrigin);
// Signed in before any body is read.
router.use(scimAuth);
router.use(express.json({ type: ['application/scim+json', 'application/json'], limit: SCIM_MAX_BODY }));

router.get('/ServiceProviderConfig', serviceProviderConfig);
router.get('/ResourceTypes', resourceTypes);
router.get('/Schemas', schemas);

router.get('/Users', getUsers);
router.post('/Users', postUser);
router.get('/Users/:id', getOneUser);
router.put('/Users/:id', putUser);
router.patch('/Users/:id', patchOneUser);
router.delete('/Users/:id', deleteOneUser);

router.get('/Groups', getGroups);
router.post('/Groups', refuseGroupChange);
router.get('/Groups/:id', getOneGroup);
router.patch('/Groups/:id', patchOneGroup);
router.put('/Groups/:id', putGroup);
router.delete('/Groups/:id', refuseGroupChange);

// A body that is not JSON or is too large: a SCIM error, not the default HTML page.
router.use((err: Error & { status?: number }, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) { next(err); return; }
  const status = err.status === 413 ? 413 : 400;
  res.status(status).type('application/scim+json').send(JSON.stringify(scimError(status, status === 413 ? 'The request body is too large.' : 'The request body is not valid JSON.', 'invalidSyntax')));
});

export default router;
