import { timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { env } from '../config/env';
import { isEmailKind } from '../services/email/catalog';
import { PAGE_CSP, previewIndexPage, unsubscribeConfirmPage, unsubscribeResultPage } from '../services/email/pages';
import { sampleEmail } from '../services/email/samples';
import { parseProviderEvent, reasonFor, suppress } from '../services/email/suppression';
import { applyUnsubscribe, describeScope } from '../services/email/unsubscribe';
import { readUnsubscribeToken } from '../services/email/unsubscribeToken';
import { logger } from '../utils/logger';

/**
 * Email endpoints (docs/EMAILS.md):
 *  - GET  /api/email/unsubscribe/:token  confirm page (a GET never changes anything: mail scanners follow links)
 *  - POST /api/email/unsubscribe/:token  one-click (RFC 8058, body List-Unsubscribe=One-Click) or the page's button
 *  - POST /api/email/events              bounce/complaint webhook (X-Email-Webhook-Key), feeds the suppression list
 *  - GET  /api/dev/emails[/:kind]        preview of every email with sample data (never mounted in production)
 */

function sendPage(res: Response, status: number, html: string): void {
  res.status(status).setHeader('Content-Security-Policy', PAGE_CSP);
  res.setHeader('Cache-Control', 'no-store');
  res.type('html').send(html);
}

export const getUnsubscribe = (req: Request, res: Response): void => {
  const scope = readUnsubscribeToken(env.JWT_SECRET, req.params.token);
  if (!scope) { sendPage(res, 400, unsubscribeResultPage('The link is incomplete or was changed. Use the link in the newest email, or change your settings in Cue.', false)); return; }
  sendPage(res, 200, unsubscribeConfirmPage(describeScope(scope)));
};

export const postUnsubscribe = async (req: Request, res: Response): Promise<void> => {
  const scope = readUnsubscribeToken(env.JWT_SECRET, req.params.token);
  const oneClick = (req.body as Record<string, unknown> | undefined)?.['List-Unsubscribe'] === 'One-Click';
  if (!scope) {
    if (oneClick) { res.status(400).type('text').send('Invalid unsubscribe link'); return; }
    sendPage(res, 400, unsubscribeResultPage('The link is incomplete or was changed.', false));
    return;
  }
  try {
    const result = await applyUnsubscribe(scope);
    logger.info('Email unsubscribe', { scope: scope.t, ok: result.ok, oneClick });
    if (oneClick) { res.status(result.ok ? 200 : 404).type('text').send(result.ok ? 'Unsubscribed' : 'Not found'); return; }
    sendPage(res, result.ok ? 200 : 404, unsubscribeResultPage(result.message, result.ok));
  } catch (error) {
    logger.error('Unsubscribe failed', error as Error);
    if (oneClick) { res.status(500).type('text').send('Try again later'); return; }
    sendPage(res, 500, unsubscribeResultPage('Something went wrong on our side. Try again in a minute.', false));
  }
};

function webhookKeyOk(given: unknown): boolean {
  if (!env.EMAIL_WEBHOOK_SECRET || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(env.EMAIL_WEBHOOK_SECRET);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Normalised provider event: { type: 'bounce' | 'complaint', email, permanent?, detail? }. 404 while no secret is set. */
export const postEmailEvent = async (req: Request, res: Response): Promise<void> => {
  if (!env.EMAIL_WEBHOOK_SECRET) { res.status(404).json({ success: false }); return; }
  if (!webhookKeyOk(req.get('X-Email-Webhook-Key'))) { res.status(401).json({ success: false }); return; }
  const event = parseProviderEvent(req.body);
  if (!event) { res.status(400).json({ success: false, message: 'Expected { type, email, permanent?, detail? }' }); return; }
  const reason = reasonFor(event);
  if (!reason) {
    logger.info('Soft bounce noted, address kept', { type: event.type });
    res.json({ success: true, suppressed: false });
    return;
  }
  try {
    await suppress(event.email, reason, 'webhook', event.detail);
    res.json({ success: true, suppressed: true });
  } catch (error) {
    logger.error('Suppression not stored', error as Error);
    res.status(500).json({ success: false });
  }
};

/** Belt and braces: the route is not mounted in production, and answers 404 there even if it were. */
const previewAllowed = (res: Response): boolean => {
  if (env.NODE_ENV !== 'production') return true;
  res.status(404).end();
  return false;
};

export const getEmailPreviewIndex = (_req: Request, res: Response): void => {
  if (!previewAllowed(res)) return;
  sendPage(res, 200, previewIndexPage());
};

export const getEmailPreview = (req: Request, res: Response): void => {
  if (!previewAllowed(res)) return;
  const kind = req.params.kind;
  if (!isEmailKind(kind)) { res.status(404).type('text').send('No such email kind'); return; }
  const m = sampleEmail(kind);
  if (req.query.format === 'text') { res.setHeader('Content-Security-Policy', PAGE_CSP); res.type('text').send(`Subject: ${m.subject}\n\n${m.text}`); return; }
  sendPage(res, 200, m.html);
};
