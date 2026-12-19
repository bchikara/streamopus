import { Server, Socket } from 'socket.io';
import mongoose from 'mongoose';
import { logger } from '../../utils/logger';
import ChatMessage from '../../models/ChatMessage';
import MeetingAsk from '../../models/MeetingAsk';
import { roleIn, socketUserId } from './access';
import { guestCanIn } from '../../services/guestPermissions';
import { allowOrSlowDown } from '../../services/socketRateLimit';
import { shareText } from '../../utils/meetingAssistant';

/**
 * "Share to chat" for an answer of the live meeting assistant
 * (services/meetingAssistant.ts). Answers are private to the asker; this posts
 * one, as the asker, to the meeting's chat, exactly as it was answered (the
 * text comes from the stored question, never from the payload). Same limit
 * and guest chat rule as a typed message (chatHandlers.ts).
 */

export function registerAssistantHandlers(io: Server, socket: Socket): void {
  socket.on('assistant:share', async (data: { sessionId: string; askId: string }) => {
    try {
      const role = await roleIn(socket, data.sessionId);
      const userId = socketUserId(socket);
      if (!role || !userId || !mongoose.Types.ObjectId.isValid(data.askId)) return;
      if (role === 'guest' && !(await guestCanIn(data.sessionId)).chat) { socket.emit('chat-refused', { sessionId: data.sessionId }); return; }
      const ask = await MeetingAsk.findOne({ _id: data.askId, sessionId: data.sessionId, userId });
      if (!ask) { socket.emit('assistant:share-failed', { askId: data.askId, message: 'That answer is gone' }); return; }
      if (!(await allowOrSlowDown(socket, 'chat', data.sessionId, userId))) return;
      const message = shareText({ question: ask.question, text: ask.answer, items: ask.items });
      const now = new Date();
      const row = await ChatMessage.create({
        sessionId: new mongoose.Types.ObjectId(data.sessionId), userId, userName: ask.name, message, type: 'text', timestamp: now, isEdited: false, isDeleted: false,
      });
      await MeetingAsk.updateOne({ _id: ask._id }, { $set: { sharedAt: now } });
      io.to(`studio:${data.sessionId}`).emit('chat-message-received', {
        id: String(row._id), sessionId: data.sessionId, userId, userName: ask.name, message, type: 'text', timestamp: now.getTime(),
      });
      socket.emit('assistant:shared', { askId: data.askId });
    } catch (error) {
      logger.error('Sharing an assistant answer failed', { sessionId: data?.sessionId, error: (error as Error).message });
      socket.emit('assistant:share-failed', { askId: data?.askId, message: 'Could not share that. Try again.' });
    }
  });
}
