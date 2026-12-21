import { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { addGuest, GuestError, listGuests, removeGuest, sharedWithMe } from '../services/access/guests';
import { AccessError, decideRequest, openRequests, requestAccess, viewRequest } from '../services/access/requests';
import { currentWorkspace } from '../services/workspaceAccess';
import { confirmReplyEmail, getReplyEmail, ReplyEmailError, setReplyEmail, stopConfirmations, stopReplyEmail } from '../services/review/replyEmail';
import { getSlackAlerts, removeSlackAlerts, setSlackAlerts, SlackAlertError, testSlackAlert } from '../services/collabSlack';

/**
 * Show guests (services/access/guests.ts) and "Request access"
 * (services/access/requests.ts) over REST. Thin: the services check roles
 * (404 when the caller cannot see the show or the request).
 */

const me = (req: Request): string => String(req.user?.userId);
const bodyOf = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {});

function handle(what: string, fn: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof GuestError || error instanceof AccessError || error instanceof SlackAlertError || error instanceof ReplyEmailError) {
        res.status(error.status).json({ success: false, message: error.message, ...(error instanceof GuestError && error.code ? { code: error.code } : {}) });
        return;
      }
      logger.error(`Access: ${what} failed`, error as Error);
      res.status(500).json({ success: false, message: `Could not ${what}` });
    }
  };
}

/** GET /api/access/shared: shows shared with me as a guest. */
export const getShared = handle('load shared shows', async (req, res) => { res.json({ success: true, shows: await sharedWithMe(me(req)) }); });

/** GET /api/access/shows/:projectId/guests */
export const getGuests = handle('load the guests', async (req, res) => { res.json({ success: true, ...(await listGuests(me(req), req.params.projectId)) }); });

/** POST /api/access/shows/:projectId/guests {email, role: commenter|editor, expiresInDays?} */
export const postGuest = handle('share the show', async (req, res) => {
  const b = bodyOf(req);
  const guest = await addGuest(me(req), req.params.projectId, { email: b.email, role: b.role, expiresInDays: b.expiresInDays });
  res.status(201).json({ success: true, guest });
});

/** DELETE /api/access/shows/:projectId/guests/:guestId */
export const deleteGuest = handle('remove the guest', async (req, res) => {
  await removeGuest(me(req), req.params.projectId, req.params.guestId);
  res.json({ success: true });
});

/** POST /api/access/requests {projectId | token, message?}: always "sent" unless the caller can already open it. */
export const postRequest = handle('send the request', async (req, res) => {
  const b = bodyOf(req);
  res.status(202).json({ success: true, ...(await requestAccess(me(req), { projectId: b.projectId, token: b.token, message: b.message })) });
});

/** GET /api/access/requests: open requests in the current workspace (owners and admins; others get none). */
export const getOpenRequests = handle('load the requests', async (req, res) => {
  const { ws } = await currentWorkspace(me(req));
  res.json({ success: true, requests: await openRequests(me(req), ws._id) });
});

/** GET /api/access/requests/:id */
export const getRequest = handle('load the request', async (req, res) => { res.json({ success: true, request: await viewRequest(me(req), req.params.id) }); });

/** POST /api/access/requests/:id/decision {decision: approve|deny, role?} */
export const postDecision = handle('answer the request', async (req, res) => {
  const b = bodyOf(req);
  res.json({ success: true, request: await decideRequest(me(req), req.params.id, { decision: b.decision, role: b.role }) });
});

/** GET /api/access/slack/:workspaceId: the workspace's Slack alerts, and the caller's own Slack connection to reuse. */
export const getSlack = handle('load Slack alerts', async (req, res) => { res.json({ success: true, ...(await getSlackAlerts(me(req), req.params.workspaceId)) }); });

/** PUT /api/access/slack/:workspaceId {useMyConnection: true | webhookUrl, events?} */
export const putSlack = handle('save Slack alerts', async (req, res) => {
  const b = bodyOf(req);
  res.json({ success: true, alerts: await setSlackAlerts(me(req), req.params.workspaceId, { useMyConnection: b.useMyConnection, webhookUrl: b.webhookUrl, events: b.events }) });
});

/** DELETE /api/access/slack/:workspaceId */
export const deleteSlack = handle('turn Slack alerts off', async (req, res) => { await removeSlackAlerts(me(req), req.params.workspaceId); res.json({ success: true }); });

/** POST /api/access/slack/:workspaceId/test: one line to the channel now. */
export const postSlackTest = handle('send a test to Slack', async (req, res) => { res.json({ success: true, posted: await testSlackAlert(me(req), req.params.workspaceId) }); });

const reviewerKey = (req: Request): unknown => req.get('x-reviewer-key');

/** GET /api/access/review-email/:token: whether this reviewer asked for reply emails (address masked). */
export const getReplyEmailRoute = handle('load your email choice', async (req, res) => { res.json({ success: true, ...(await getReplyEmail(req.params.token, reviewerKey(req), req.headers.cookie)) }); });

/** PUT /api/access/review-email/:token {email}: email me when someone replies to my comments here. */
export const putReplyEmail = handle('save your email', async (req, res) => { res.json({ success: true, ...(await setReplyEmail(req.params.token, reviewerKey(req), bodyOf(req).email, req.headers.cookie, req.ip ?? 'unknown')) }); });

/** POST /api/access/review-email-stop {token}: the address refuses every future confirmation (no expiry; same answer for a bad token). */
export const postReplyEmailStop = handle('stop these emails', async (req, res) => {
  const ok = await stopConfirmations(bodyOf(req).token);
  res.status(ok ? 200 : 404).json(ok ? { success: true } : { success: false, message: 'This link is not one Cue sent.' });
});

/** POST /api/access/review-email-confirm {token}: the address confirms the reply emails (single use, a day). */
export const postReplyEmailConfirm = handle('confirm the address', async (req, res) => {
  const ok = await confirmReplyEmail(bodyOf(req).token);
  res.status(ok ? 200 : 410).json(ok ? { success: true } : { success: false, message: 'This confirmation link was used already or has ended. Ask again from the review page.' });
});

/** DELETE /api/access/review-email/:token: stop, and forget the address. */
export const deleteReplyEmail = handle('stop the emails', async (req, res) => { await stopReplyEmail(req.params.token, reviewerKey(req), req.headers.cookie); res.json({ success: true }); });
