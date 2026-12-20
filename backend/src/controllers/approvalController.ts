import { Request, Response } from 'express';
import { logger } from '../utils/logger';
import {
  abilitiesOf, ApprovalError, candidatesOf, decideApproval, loadFor, openCommentLink, reopenApproval, requestApproval,
  viewApproval, withdrawApproval,
} from '../services/approvals/flow';
import { decideViaLink, linkApproval, LinkApprovalError } from '../services/approvals/viaLink';
import { recordShareActivity } from '../services/review/shareActivity';
import { openedReview, reviewAuthor } from './reviewController';
import { DECIDED_COOKIE } from '../utils/linkDecisionGuard';
import { env } from '../config/env';

const DECIDED_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

/**
 * Approvals over REST. Signed in (/api/approvals/:kind/:id, kind = export or
 * take): read the state with what the caller may do and whom they may ask,
 * request, decide, withdraw, reopen. Every route checks the caller's access
 * to the show (services/approvals/flow.ts loadFor; 404 when they cannot see
 * it). Public: POST /api/review/:token/approval for review link holders.
 */

const me = (req: Request): string => String(req.user?.userId);

function handle(what: string, fn: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof ApprovalError || error instanceof LinkApprovalError) {
        res.status(error.status).json({ success: false, message: error.message });
        return;
      }
      logger.error(`Approval: ${what} failed`, error as Error);
      res.status(500).json({ success: false, message: `Could not ${what}` });
    }
  };
}

async function answer(req: Request, res: Response, status = 200): Promise<void> {
  const l = await loadFor(me(req), req.params.kind, req.params.id);
  const can = abilitiesOf(l, me(req));
  const [approval, candidates, linkReady] = await Promise.all([
    viewApproval(l.t, l.row),
    can.request ? candidatesOf(l.ws, me(req)) : Promise.resolve([]),
    can.request ? openCommentLink(l.t) : Promise.resolve(false),
  ]);
  res.status(status).json({ success: true, approval, can, candidates, linkReady, title: l.t.title });
}

/** GET /api/approvals/:kind/:id */
export const getApproval = handle('load the approval', (req, res) => answer(req, res));

/** POST /api/approvals/:kind/:id {approvers: userId[], viaLink?: boolean, note?} */
export const postApproval = handle('send the request', async (req, res) => {
  await requestApproval(me(req), req.params.kind, req.params.id, (req.body ?? {}) as Record<string, unknown>);
  await answer(req, res, 201);
});

/** POST /api/approvals/:kind/:id/decision {decision: 'approved' | 'changes_requested', note?} */
export const postDecision = handle('save the decision', async (req, res) => {
  await decideApproval(me(req), req.params.kind, req.params.id, (req.body ?? {}) as Record<string, unknown>);
  await answer(req, res);
});

/** POST /api/approvals/:kind/:id/withdraw */
export const postWithdraw = handle('withdraw the request', async (req, res) => {
  await withdrawApproval(me(req), req.params.kind, req.params.id);
  await answer(req, res);
});

/** POST /api/approvals/:kind/:id/reopen {note?}: owners and admins unlock an approved version. */
export const postReopen = handle('reopen it', async (req, res) => {
  await reopenApproval(me(req), req.params.kind, req.params.id, (req.body as { note?: unknown } | undefined)?.note);
  await answer(req, res);
});

/** POST /api/review/:token/approval {decision, note?, name (no account)}: a review link holder decides. */
export const postReviewApproval = handle('save the decision', async (req, res) => {
  const o = await openedReview(req, res);
  if (!o) return;
  const author = reviewAuthor(o, req.body);
  if (!author) { res.status(400).json({ success: false, message: 'Add your name so the team knows who decided' }); return; }
  const cookies = (req as Request & { cookies?: Record<string, unknown> }).cookies;
  const done = await decideViaLink(o.share, o.actor, author.name, (req.body ?? {}) as Record<string, unknown>, { ip: req.ip ?? '', cookie: cookies?.[DECIDED_COOKIE] });
  if (done.cookie) {
    // This browser decided here: a fresh reviewer key from it is refused for this round (utils/linkDecisionGuard.ts).
    res.cookie(DECIDED_COOKIE, done.cookie, { httpOnly: true, secure: true, sameSite: env.NODE_ENV === 'production' ? 'strict' : 'none', maxAge: DECIDED_MAX_AGE_MS, path: `/api/review/${encodeURIComponent(String(req.params.token))}` });
  }
  const decision = (req.body as { decision?: unknown } | undefined)?.decision;
  if (decision === 'approved' || decision === 'changes_requested') void recordShareActivity(o.share, o.actor, decision, author.name);
  res.json({ success: true, approval: await linkApproval(o.share, o.actor) });
});
