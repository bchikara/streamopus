import type { Server } from 'socket.io';

/**
 * The running Socket.io server, for code that only emits to a user's room
 * (notifications). Kept apart from socketService so importing it does not
 * load the socket handlers, and through them the queue workers.
 */

let ref: Server | null = null;

export function setSocketRef(io: Server): void { ref = io; }

export function socketRef(): Server | null { return ref; }
