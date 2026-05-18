import { Server, Socket } from 'socket.io';
import mongoose from 'mongoose';
import { logger } from '../../utils/logger';
import SessionStateService from '../../services/SessionStateService';
import ChatMessage from '../../models/ChatMessage';
import { fetchLinkPreview, extractUrls } from '../../services/linkPreviewService';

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
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant) return;

      const urls = extractUrls(data.message);

      const chatMessage = new ChatMessage({
        sessionId: new mongoose.Types.ObjectId(data.sessionId),
        userId: data.userId,
        userName: data.userName,
        message: data.message,
        type: urls.length > 0 ? 'link' : data.type,
        timestamp: new Date(data.timestamp),
        linkPreview: data.linkPreview,
        emojiUrl: data.emojiUrl,
        stickerUrl: data.stickerUrl,
        isEdited: false,
        isDeleted: false,
      });
      await chatMessage.save();

      const messageId = (chatMessage._id as any).toString();
      io.to(`studio:${data.sessionId}`).emit('chat-message-received', {
        id: messageId,
        sessionId: data.sessionId,
        userId: data.userId,
        userName: data.userName,
        message: data.message,
        type: chatMessage.type,
        timestamp: data.timestamp,
        linkPreview: data.linkPreview,
        emojiUrl: data.emojiUrl,
        stickerUrl: data.stickerUrl,
      });

      // Best-effort async link preview — failure is non-fatal
      if (urls.length > 0 && !data.linkPreview) {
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
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant) return;
      socket.to(`studio:${data.sessionId}`).emit('chat-user-typing', { userId: data.userId, userName: data.userName });
    } catch (error) {
      logger.error('Error handling chat typing-start', { error: (error as Error).message });
    }
  });

  socket.on('chat-typing-stop', async (data: { sessionId: string; userId: string }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant) return;
      socket.to(`studio:${data.sessionId}`).emit('chat-user-stopped-typing', { userId: data.userId });
    } catch (error) {
      logger.error('Error handling chat typing-stop', { error: (error as Error).message });
    }
  });

  socket.on('chat-load-messages', async (data: { sessionId: string; before?: Date; limit?: number }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant) { socket.emit('chat-error', { error: 'Unauthorized' }); return; }

      const limit = data.limit || 20;
      const query: Record<string, unknown> = {
        sessionId: new mongoose.Types.ObjectId(data.sessionId),
        isDeleted: false,
      };
      if (data.before) query.timestamp = { $lt: new Date(data.before) };

      const messages = await ChatMessage.find(query).sort({ timestamp: -1 }).limit(limit).lean();
      messages.reverse();

      socket.emit('chat-messages-loaded', {
        messages: messages.map(msg => ({
          id: (msg._id as any).toString(),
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

  socket.on('chat-delete-message', async (data: { sessionId: string; messageId: string; userId: string }) => {
    try {
      const participant = await SessionStateService.getParticipantBySocket(socket.id);
      if (!participant) return;

      const message = await ChatMessage.findById(data.messageId);
      if (!message) { socket.emit('chat-error', { error: 'Message not found' }); return; }

      if (message.userId !== data.userId && participant.role !== 'host') {
        socket.emit('chat-error', { error: 'Unauthorized to delete this message' });
        return;
      }

      message.isDeleted = true;
      message.deletedAt = new Date();
      await message.save();

      io.to(`studio:${data.sessionId}`).emit('chat-message-deleted', {
        messageId: data.messageId,
        sessionId: data.sessionId,
      });
    } catch (error) {
      logger.error('Error deleting chat message', { error: (error as Error).message });
      socket.emit('chat-error', { error: 'Failed to delete message' });
    }
  });
}
