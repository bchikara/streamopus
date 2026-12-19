import { Server, Socket } from 'socket.io';
import mongoose from 'mongoose';
import { logger } from '../../utils/logger';
import SessionStateService from '../../services/SessionStateService';
import ChatMessage from '../../models/ChatMessage';
import { fetchLinkPreview, extractUrls } from '../../services/linkPreviewService';
import { roleIn, socketUserId } from './access';
import { guestCanIn } from '../../services/guestPermissions';
import { chatTimestamp, safeHttpUrl } from '../../utils/chatPayload';
import { allowOrSlowDown } from '../../services/socketRateLimit';
import { recordActivity } from '../../services/activity';
import Session from '../../models/Session';

const MAX_MESSAGE = 4000;

interface ChatMessageData {
  sessionId: string;
  userId: string;
  userName: string;
  message: string;
  type: 'text' | 'emoji' | 'sticker' | 'link';
  timestamp: number;
  linkPreview?: { url: string; title?: string; description?: string; image?: string; siteName?: string };
  emojiUrl?: string;
  stickerUrl?: string;
}

export function registerChatHandlers(io: Server, socket: Socket): void {
  socket.on('chat-message', async (data: ChatMessageData) => {
    try {
      // Who is talking comes from the signed-in socket, never from the payload.
      const role = await roleIn(socket, data.sessionId);
      if (!role) return;
      // The host can turn chat off for guests; they still read it.
      if (role === 'guest' && !(await guestCanIn(data.sessionId)).chat) { socket.emit('chat-refused', { sessionId: data.sessionId }); return; }
      if (typeof data.message !== 'string' || !data.message.trim() || data.message.length > MAX_MESSAGE) return;
      const userId = socketUserId(socket) as string;
      // Per person and session, shared by every tab and server (services/socketRateLimit.ts).
      if (!(await allowOrSlowDown(socket, 'chat', data.sessionId, userId))) return;
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      const userName = participant && String(participant.userId) === userId ? participant.name : (typeof data.userName === 'string' ? data.userName.slice(0, 80) : 'Guest');
      const type = (['text', 'emoji', 'sticker', 'link'] as const).includes(data.type) ? data.type : 'text';

      const urls = extractUrls(data.message);
      // Previews come from the server only; pictures must be http(s) links (utils/chatPayload.ts).
      const emojiUrl = safeHttpUrl(data.emojiUrl);
      const stickerUrl = safeHttpUrl(data.stickerUrl);
      const timestamp = chatTimestamp(data.timestamp);

      const chatMessage = new ChatMessage({
        sessionId: new mongoose.Types.ObjectId(data.sessionId),
        userId,
        userName,
        message: data.message,
        type: urls.length > 0 ? 'link' : type,
        timestamp: new Date(timestamp),
        emojiUrl,
        stickerUrl,
        isEdited: false,
        isDeleted: false,
      });
      await chatMessage.save();

      const messageId = String(chatMessage._id);
      io.to(`studio:${data.sessionId}`).emit('chat-message-received', {
        id: messageId,
        sessionId: data.sessionId,
        userId,
        userName,
        message: data.message,
        type: chatMessage.type,
        timestamp,
        emojiUrl,
        stickerUrl,
      });

      // Best-effort async link preview — failure is non-fatal
      if (urls.length > 0) {
        fetchLinkPreview(urls[0])
          .then(async (preview) => {
            if (!preview) return;
            const linkPreview = { url: preview.url, title: preview.title, description: preview.description, image: preview.image, siteName: preview.siteName };
            await ChatMessage.findByIdAndUpdate(chatMessage._id, { linkPreview });
            io.to(`studio:${data.sessionId}`).emit('chat-link-preview-ready', { messageId, linkPreview });
          })
          .catch((err: Error) => {
            logger.debug('Link preview fetch failed', { url: urls[0], error: err.message });
          });
      }
    } catch (error) {
      logger.error('Error handling chat message', { sessionId: data.sessionId, error: (error as Error).message });
      socket.emit('chat-error', { error: 'Failed to send message' });
    }
  });

  socket.on('chat-typing-start', async (data: { sessionId: string; userId: string; userName: string }) => {
    try {
      if (!(await roleIn(socket, data.sessionId))) return;
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      socket.to(`studio:${data.sessionId}`).emit('chat-user-typing', { userId: socketUserId(socket), userName: participant?.name ?? data.userName });
    } catch (error) {
      logger.error('Error handling chat typing-start', { error: (error as Error).message });
    }
  });

  socket.on('chat-typing-stop', async (data: { sessionId: string; userId: string }) => {
    try {
      if (!(await roleIn(socket, data.sessionId))) return;
      socket.to(`studio:${data.sessionId}`).emit('chat-user-stopped-typing', { userId: socketUserId(socket) });
    } catch (error) {
      logger.error('Error handling chat typing-stop', { error: (error as Error).message });
    }
  });

  socket.on('chat-load-messages', async (data: { sessionId: string; before?: Date; limit?: number }) => {
    try {
      if (!(await roleIn(socket, data.sessionId))) { socket.emit('chat-error', { error: 'Unauthorized' }); return; }

      const limit = Math.min(Math.max(Number(data.limit) || 20, 1), 100);
      const query: Record<string, unknown> = {
        sessionId: new mongoose.Types.ObjectId(data.sessionId),
        isDeleted: false,
      };
      if (data.before) query.timestamp = { $lt: new Date(data.before) };

      const messages = await ChatMessage.find(query).sort({ timestamp: -1 }).limit(limit).lean();
      messages.reverse();

      socket.emit('chat-messages-loaded', {
        messages: messages.map(msg => ({
          id: String(msg._id),
          sessionId: data.sessionId,
          userId: msg.userId,
          userName: msg.userName,
          message: msg.message,
          type: msg.type,
          timestamp: (msg.timestamp as Date).getTime(),
          linkPreview: msg.linkPreview,
          emojiUrl: msg.emojiUrl,
          stickerUrl: msg.stickerUrl,
        })),
        hasMore: messages.length === limit,
      });
    } catch (error) {
      logger.error('Error loading chat messages', { error: (error as Error).message });
      socket.emit('chat-error', { error: 'Failed to load messages' });
    }
  });

  socket.on('chat-delete-message', async (data: { sessionId: string; messageId: string }) => {
    try {
      await deleteMessage(io, socket, data);
    } catch (error) {
      logger.error('Error deleting chat message', { error: (error as Error).message });
      socket.emit('chat-error', { error: 'Failed to delete message' });
    }
  });
}

/**
 * Delete for everyone: your own message, or anyone's when you run the show
 * (host or producer). A crew member removing someone else's message is
 * moderation, so it goes in the show's activity log (who, whose, which
 * session; never the text). Deleting again only repeats the broadcast.
 */
async function deleteMessage(io: Server, socket: Socket, data: { sessionId: string; messageId: string }): Promise<void> {
  const role = await roleIn(socket, data?.sessionId);
  if (!role || typeof data.messageId !== 'string' || !mongoose.Types.ObjectId.isValid(data.messageId)) return;
  const message = await ChatMessage.findOne({ _id: data.messageId, sessionId: data.sessionId });
  if (!message) { socket.emit('chat-error', { error: 'Message not found' }); return; }
  const me = socketUserId(socket);
  const own = String(message.userId) === me;
  if (!own && role !== 'host' && role !== 'producer') {
    socket.emit('chat-error', { error: 'Unauthorized to delete this message' });
    return;
  }
  const claimed = await ChatMessage.updateOne({ _id: message._id, isDeleted: false }, { $set: { isDeleted: true, deletedAt: new Date() } });
  if (claimed.modifiedCount === 1 && !own) void logChatModeration(me, data.sessionId, message.userName);
  io.to(`studio:${data.sessionId}`).emit('chat-message-deleted', { messageId: data.messageId, sessionId: data.sessionId });
}

async function logChatModeration(actorId: string | undefined, sessionId: string, author: string): Promise<void> {
  try {
    const session = await Session.findById(sessionId).select('name userId projectId').lean<{ _id: unknown; name?: string; userId?: unknown; projectId?: unknown }>();
    if (!session) return;
    const where = session.projectId ? { projectId: session.projectId } : { doc: { userId: session.userId } };
    await recordActivity({
      actorId: actorId ?? null, action: 'live.chat_deleted', where,
      target: { kind: 'session', id: session._id, name: session.name ?? 'Session' },
      detail: `A message from ${String(author || 'someone').slice(0, 80)}`,
    });
  } catch (error) {
    logger.warn('Chat deletion not logged', { error: (error as Error).message });
  }
}
