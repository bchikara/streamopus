import fs from 'fs';
import path from 'path';
import { randomBytes } from 'crypto';

/**
 * The development outbox (EMAIL_MODE=outbox): every email is written here as
 * one JSON file instead of being sent, so checks and browser tests can read
 * what a person would have received, calendar file included, and nothing
 * leaves the machine. No env access here: callers pass the folder.
 */

export type CalendarMethod = 'PUBLISH' | 'REQUEST' | 'CANCEL';

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  icalEvent?: { filename: string; method: CalendarMethod; content: string };
}

export interface OutboxMessage extends OutgoingEmail {
  id: string;
  /** ISO time it was written. */
  at: string;
}

export function writeOutbox(dir: string, mail: OutgoingEmail, now = Date.now()): OutboxMessage {
  fs.mkdirSync(dir, { recursive: true });
  // Time first so a plain sort of the names is the order they were sent.
  const id = `${String(now).padStart(15, '0')}-${randomBytes(4).toString('hex')}`;
  const message: OutboxMessage = { id, at: new Date(now).toISOString(), ...mail };
  const file = path.join(dir, `${id}.json`);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(message, null, 2));
  fs.renameSync(`${file}.tmp`, file);
  return message;
}

/** Every message in the outbox, oldest first; `to` narrows it to one address. */
export function readOutbox(dir: string, to?: string): OutboxMessage[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as OutboxMessage)
    .filter((m) => !to || m.to.toLowerCase() === to.toLowerCase());
}

// RFC 2606 / 6761 names that never belong to a person, plus the guest identities (guest.cue.invalid).
const RESERVED = /(^|\.)(test|invalid|localhost|example|local)$|(^|\.)example\.(com|net|org)$/i;

/** True for an address no real person can own; sending mode refuses these, so a test can never reach SMTP. */
export function isReservedTestAddress(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@').pop() ?? '';
  return RESERVED.test(domain);
}
