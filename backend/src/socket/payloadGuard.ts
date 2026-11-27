import type { Socket } from 'socket.io';
import { logger } from '../utils/logger';
import { checkPayload, type Verdict } from '../utils/socketPayload';
import { EVENT_RULES } from './eventRules';

/**
 * Socket middleware: every incoming event is checked against its rule
 * (socket/eventRules.ts) before any handler runs. A packet that breaks it, or
 * names an event with no rule, is dropped; an acknowledgement callback is
 * answered { ok: false } so a waiting client does not hang. Socket.io's own
 * events (connect, disconnect, disconnecting) never pass through here.
 */

export function verdictFor(event: unknown, args: unknown[]): Verdict {
  if (typeof event !== 'string') return { ok: false, reason: 'no-event' };
  const rule = Object.prototype.hasOwnProperty.call(EVENT_RULES, event) ? EVENT_RULES[event] : undefined;
  return rule ? checkPayload(rule, args) : { ok: false, reason: 'unknown-event' };
}

export function guardPayloads(socket: Socket): void {
  socket.use((packet, next) => {
    const [event, ...args] = packet as unknown[];
    const verdict = verdictFor(event, args);
    if (verdict.ok) { next(); return; }
    logger.debug('Socket event refused', { event: typeof event === 'string' ? event.slice(0, 64) : typeof event, reason: verdict.reason, socketId: socket.id });
    const ack = args[args.length - 1];
    if (typeof ack === 'function') (ack as (r: unknown) => void)({ ok: false, message: 'That request was not understood.' });
  });
}
