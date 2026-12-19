import { Request, Response } from 'express';
import { env } from '../config/env';
import { sendEmail } from '../services/emailService';
import { contactFormMail } from '../services/email/templates/support';
import { logger } from '../utils/logger';
import { comingSoon } from '../utils/comingSoon';

/**
 * Public contact form. Validates, drops obvious bots (a hidden `company`
 * field humans never fill), and emails the message to CONTACT_INBOX with the
 * sender as reply-to. When no inbox or mailer is configured it answers 503,
 * so the page can say so honestly instead of pretending it sent.
 */

const TOPICS = ['general', 'support', 'sales', 'press'] as const;
type Topic = (typeof TOPICS)[number];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface ContactInput { name: string; email: string; topic: Topic; message: string }

function parse(body: unknown): { input?: ContactInput; error?: string } {
  if (typeof body !== 'object' || body === null) return { error: 'Missing form data' };
  const b = body as Record<string, unknown>;
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  const email = typeof b.email === 'string' ? b.email.trim() : '';
  const message = typeof b.message === 'string' ? b.message.trim() : '';
  const topic = TOPICS.find((t) => t === b.topic) ?? 'general';
  if (!name || name.length > 100) return { error: 'Enter your name' };
  if (!EMAIL_RE.test(email) || email.length > 200) return { error: 'Enter a valid email address' };
  if (message.length < 10) return { error: 'Write a little more so we can help' };
  if (message.length > 5000) return { error: 'Keep the message under 5,000 characters' };
  return { input: { name, email, topic, message } };
}

export const submitContact = async (req: Request, res: Response): Promise<void> => {
  const honeypot = (req.body as Record<string, unknown> | undefined)?.company;
  if (typeof honeypot === 'string' && honeypot.length > 0) {
    res.status(202).json({ success: true });
    return;
  }

  const { input, error } = parse(req.body);
  if (!input) {
    res.status(400).json({ success: false, error });
    return;
  }

  if (!env.CONTACT_INBOX || !env.EMAIL_USER) {
    res.status(503).json({ success: false, error: comingSoon('The contact form') });
    return;
  }

  try {
    await sendEmail({ kind: 'contact_form', to: env.CONTACT_INBOX, replyTo: input.email, ...contactFormMail(input) });
    res.status(202).json({ success: true });
  } catch (err) {
    logger.error('Contact form delivery failed', err as Error);
    res.status(502).json({ success: false, error: 'Your message could not be sent. Try again in a few minutes.' });
  }
};
