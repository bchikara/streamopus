'use client';

import { motion, AnimatePresence } from 'framer-motion';
import type { ChatMessage } from '@/types/chat';
import { ChatBubble } from './ChatBubble';
import { getDateLabel, groupMessages, groupMessagesByDay, isSystemLine } from './chatGrouping';

/** The day-grouped, person-grouped messages and the typing line (ChatSidebar's scroll area). */
export function ChatMessageList({ messages, currentUserId, showDateBadges, canModerate = false, onDelete }: {
  messages: ChatMessage[]; currentUserId: string; showDateBadges: boolean;
  /** Host and producers: delete anyone's message for everyone. Everyone may delete their own. */
  canModerate?: boolean; onDelete?: (id: string) => void;
}) {
  const dayGroups = groupMessagesByDay(messages);
  return (
    <AnimatePresence mode="popLayout">
      {Object.entries(dayGroups).map(([dayKey, dayMessages]) => {
        const messageGroups = groupMessages(dayMessages);
        const firstMessageTime = dayMessages[0]?.timestamp || Date.now();
        return (
          <div key={dayKey}>
            {/* Sticky day header, shown only while scrolling. */}
            {showDateBadges && (
              <div className="sticky top-0 z-10 flex items-center justify-center py-2 mb-4 transition-opacity duration-300">
                <div className="rounded-full border border-black/10 bg-white px-3 py-1 text-[12px] text-[#4A4E55]">
                  {getDateLabel(firstMessageTime)}
                </div>
              </div>
            )}
            {messageGroups.map((group) => isSystemLine(group.messages[0]) ? (
              // Teams' "X started recording" line: centred, quiet, part of the conversation's record. Never faded:
              // secondary text #4A4E55 (8.4:1 on white), the time #676B72 (5.3:1), both over WCAG AA.
              <motion.p key={`system-${group.messages[0].id}`} initial={{ y: 6 }} animate={{ y: 0 }} data-testid="chat-system-line"
                className="mb-4 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-center text-[13px] font-medium text-[#4A4E55]">
                <span className="h-2 w-2 shrink-0 rounded-full bg-[#FF3B1F]" aria-hidden="true" />
                <span className="min-w-0">{group.messages[0].message}</span>
                <span className="shrink-0 tabular-nums font-normal text-[#676B72]">{new Date(group.messages[0].timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
              </motion.p>
            ) : (
              <motion.div
                key={`group-${group.userId}-${group.startTime}`}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.8 }}
                className="mb-4"
              >
                {group.userId !== currentUserId && (
                  <div className="pl-10 mb-1 min-w-0">
                    <span className="block truncate text-[12px] font-semibold text-[#4A4E55]">{group.userName}</span>
                  </div>
                )}
                <div className={`flex flex-col gap-1 w-full ${group.userId === currentUserId ? 'items-end justify-end' : 'items-start justify-start'}`}>
                  {group.messages.map((msg, i) => (
                    <ChatBubble key={msg.id} msg={msg} fromMe={msg.userId === currentUserId} index={i} count={group.messages.length} onDelete={onDelete && (canModerate || msg.userId === currentUserId) ? () => onDelete(msg.id) : undefined} />
                  ))}
                </div>
              </motion.div>
            ))}
          </div>
        );
      })}
    </AnimatePresence>
  );
}

export function TypingLine({ typingUsers }: { typingUsers: Set<string> }) {
  if (typingUsers.size === 0) return null;
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex min-w-0 items-center gap-2 text-sm text-[#4A4E55]"
    >
      <div className="flex gap-1">
        <span className="h-2 w-2 rounded-full bg-[#4A4E55] animate-bounce" style={{ animationDelay: '0ms' }}></span>
        <span className="h-2 w-2 rounded-full bg-[#4A4E55] animate-bounce" style={{ animationDelay: '150ms' }}></span>
        <span className="h-2 w-2 rounded-full bg-[#4A4E55] animate-bounce" style={{ animationDelay: '300ms' }}></span>
      </div>
      <span className="min-w-0 truncate">
        {Array.from(typingUsers).slice(0, 2).join(', ')}
        {typingUsers.size > 2 && ` +${typingUsers.size - 2}`}
        {' '}typing...
      </span>
    </motion.div>
  );
}
