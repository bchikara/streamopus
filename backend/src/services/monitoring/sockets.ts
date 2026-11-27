import type { Socket } from 'socket.io';
import { runInContext, step } from './context';
import { reportError } from './reporter';
import { bump } from './signals';
import { socketTags } from './tags';

/**
 * Every studio socket handler, old and new, reports its errors in one place:
 * installed as the first socket middleware (socketService), it wraps each
 * listener the connection registers afterwards. A handler that throws, or
 * whose promise rejects, is reported with tags feature=socket, the event
 * name and the hashed session id from its payload, and does not take the
 * process down (an uncaught throw inside an event listener would).
 */

type Listener = (...args: unknown[]) => unknown;

function wrap(event: string, listener: Listener): Listener {
  return function wrapped(this: unknown, ...args: unknown[]) {
    return runInContext(socketTags(event, args[0]), () => {
      step(`socket ${event}`);
      const fail = (error: unknown) => { bump('socket-error'); reportError(error); };
      try {
        const r = listener.apply(this, args);
        // Socket.io ignores a listener's return value; the caught promise leaves no unhandled rejection behind.
        if (r && typeof (r as Promise<unknown>).then === 'function') return (r as Promise<unknown>).catch(fail);
        return r;
      } catch (error) {
        fail(error);
        return undefined;
      }
    });
  };
}

export function instrumentSocket(socket: Socket): void {
  const on = socket.on.bind(socket) as (event: string, listener: Listener) => Socket;
  (socket as unknown as { on: (event: string, listener: Listener) => Socket }).on = (event, listener) => on(event, wrap(event, listener));
}
