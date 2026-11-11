'use client';

import { logger } from '@/lib/logger';

import React, { useState, useRef, useEffect } from 'react';
import { X, Send, Loader2, Link as LinkIcon, MessageCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Socket } from 'socket.io-client';
import { Sheet } from '@/components/cue/Sheet';
import { useChatContext } from '@/contexts/ChatContext';
import { useToast } from '@/contexts/ToastContext';
import type { ChatMessage } from '@/types/chat';

export type { ChatMessage } from '@/types/chat';

interface MessageGroup {
  userId: string;
  userName: string;
  messages: ChatMessage[];
  startTime: number;
}

interface ChatSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  sessionId: string;
  currentUserId: string;
  currentUserName: string;
  socket: Socket | null;
}

const MESSAGES_PER_PAGE = 20;

export default function ChatSidebar({
  isOpen,
  onClose,
  sessionId,
  currentUserId,
  currentUserName,
  socket,
}: ChatSidebarProps) {
  const { sessionMessages, setSessionMessages, appendMessage, prependMessages, updateMessage } = useChatContext();
  const { showToast } = useToast();

  // Get messages for current session from context
  const messages = sessionMessages[sessionId] || [];

  const [inputValue, setInputValue] = useState('');
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(true);
  const [typingUsers, setTypingUsers] = useState<Set<string>>(new Set());
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const [showDateBadges, setShowDateBadges] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const scrollTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const previousMessageCountRef = useRef<number>(0);
  const isPaginationUpdateRef = useRef<boolean>(false);

  // Helper to format date labels
  const getDateLabel = (timestamp: number): string => {
    const messageDate = new Date(timestamp);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    // Reset time parts for comparison
    const resetTime = (date: Date) => {
      date.setHours(0, 0, 0, 0);
      return date;
    };

    const msgDate = resetTime(new Date(messageDate));
    const todayDate = resetTime(new Date(today));
    const yesterdayDate = resetTime(new Date(yesterday));

    if (msgDate.getTime() === todayDate.getTime()) {
      return 'Today';
    } else if (msgDate.getTime() === yesterdayDate.getTime()) {
      return 'Yesterday';
    } else {
      return messageDate.toLocaleDateString([], {
        day: 'numeric',
        month: 'short',
        year: messageDate.getFullYear() !== today.getFullYear() ? 'numeric' : undefined,
      });
    }
  };

  // Group messages by day
  const groupMessagesByDay = (messages: ChatMessage[]) => {
    const dayGroups: { [key: string]: ChatMessage[] } = {};

    messages.forEach((msg) => {
      const dayKey = new Date(msg.timestamp).toDateString();
      if (!dayGroups[dayKey]) {
        dayGroups[dayKey] = [];
      }
      dayGroups[dayKey].push(msg);
    });

    return dayGroups;
  };

  // Group messages by user (consecutive messages from same user within 5 minutes)
  const groupMessages = (messages: ChatMessage[]): MessageGroup[] => {
    const groups: MessageGroup[] = [];
    const MAX_GROUP_TIME = 5 * 60 * 1000; // 5 minutes

    messages.forEach((msg) => {
      const lastGroup = groups[groups.length - 1];

      // Check if we should add to existing group
      if (
        lastGroup &&
        lastGroup.userId === msg.userId &&
        msg.timestamp - lastGroup.messages[lastGroup.messages.length - 1].timestamp < MAX_GROUP_TIME
      ) {
        lastGroup.messages.push(msg);
      } else {
        // Create new group
        groups.push({
          userId: msg.userId,
          userName: msg.userName,
          messages: [msg],
          startTime: msg.timestamp,
        });
      }
    });

    return groups;
  };

  const dayGroups = groupMessagesByDay(messages);

  // Detect URLs in message text
  const detectUrls = (text: string): string[] => {
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    return text.match(urlRegex) || [];
  };

  // Auto-scroll to bottom on new messages
  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  };

  // Check if user is scrolled near bottom
  const isNearBottom = () => {
    if (!messagesContainerRef.current) return true;

    const { scrollTop, scrollHeight, clientHeight } = messagesContainerRef.current;
    const threshold = 150; // pixels from bottom
    return scrollHeight - scrollTop - clientHeight < threshold;
  };

  // Scroll to bottom when new messages arrive (not during load more)
  useEffect(() => {
    if (messages.length === 0) return;

    const isNewMessage = messages.length > previousMessageCountRef.current;
    const isFirstLoad = previousMessageCountRef.current === 0;

    // Skip auto-scroll if this was a pagination update
    if (isPaginationUpdateRef.current) {
      isPaginationUpdateRef.current = false;
      previousMessageCountRef.current = messages.length;
      return;
    }

    // Only scroll if we're not loading more (pagination)
    if (!isLoadingMore && isNewMessage) {
      // Check if it's the user's own message (last message)
      const lastMessage = messages[messages.length - 1];
      const isOwnMessage = lastMessage?.userId === currentUserId;

      // Auto-scroll only if:
      // 1. First load, OR
      // 2. User's own message, OR
      // 3. User is already near the bottom
      if (isFirstLoad || isOwnMessage || isNearBottom()) {
        const behavior = isFirstLoad ? 'auto' : 'smooth';
        setTimeout(() => scrollToBottom(behavior), 100);
      }
    }

    previousMessageCountRef.current = messages.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scroll logic keys off messages.length + refs; depending on the messages array identity would double-fire auto-scroll
  }, [messages.length, isLoadingMore, currentUserId]);

  // Load initial messages when sidebar opens
  useEffect(() => {
    if (isOpen && socket && isInitialLoad) {
      loadMessages();
      // Don't set isInitialLoad to false here - let the handler do it after messages load
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadMessages is a stable emitter recreated each render; gating on isOpen/socket/isInitialLoad is the intended trigger
  }, [isOpen, socket, isInitialLoad]);

  // Reset flags when sidebar closes (but keep messages in context)
  useEffect(() => {
    if (!isOpen) {
      // Reset flags but DON'T clear messages - they're cached in context
      setIsInitialLoad(messages.length === 0); // Only initial load if no messages cached
      previousMessageCountRef.current = 0;
      isPaginationUpdateRef.current = false;
      setShowDateBadges(false);
    }
  }, [isOpen, messages.length]);

  // Socket event listeners
  useEffect(() => {
    if (!socket) return;

    // Handle received messages
    const handleMessageReceived = (data: ChatMessage) => {
      appendMessage(sessionId, {
        id: data.id,
        userId: data.userId,
        userName: data.userName,
        message: data.message,
        type: data.type,
        timestamp: data.timestamp,
        linkPreview: data.linkPreview,
        emojiUrl: data.emojiUrl,
        stickerUrl: data.stickerUrl,
      });
    };

    // Handle loaded messages (pagination)
    const handleMessagesLoaded = (data: { messages: ChatMessage[]; hasMore: boolean }) => {

      if (isLoadingMore) {
        // Mark this as a pagination update to prevent auto-scroll
        isPaginationUpdateRef.current = true;

        // Prepend older messages (pagination)
        prependMessages(sessionId, data.messages);
        setIsLoadingMore(false);
      } else {
        // Initial load - only load if we don't have messages cached
        if (messages.length === 0) {
          setSessionMessages(sessionId, data.messages);
        }
        setIsInitialLoad(false);
      }

      setHasMoreMessages(data.hasMore);
    };

    // Handle typing indicators
    const handleUserTyping = (data: { userId: string; userName: string }) => {
      if (data.userId !== currentUserId) {
        setTypingUsers((prev) => new Set(prev).add(data.userName));
      }
    };

    const handleUserStoppedTyping = (_data: { userId: string }) => {
      // Simplified: clear all typing indicators (no userId->userName map maintained yet)
      setTypingUsers(() => new Set());
    };

    // Handle message deletion
    const handleMessageDeleted = (data: { messageId: string }) => {
      const currentMessages = sessionMessages[sessionId] || [];
      setSessionMessages(sessionId, currentMessages.filter((msg) => msg.id !== data.messageId));
    };

    // Handle link preview update
    const handleLinkPreviewUpdate = (data: {
      messageId: string;
      linkPreview: {
        url: string;
        title?: string;
        description?: string;
        image?: string;
        siteName?: string;
      };
    }) => {
      updateMessage(sessionId, data.messageId, {
        linkPreview: data.linkPreview,
        type: 'link',
      });
    };

    // Handle errors
    const handleChatError = (data: { error: string }) => {
      logger.error('❌ [Chat] Error:', data.error);
      showToast('error', data.error || 'Failed to send message. Please try again.');
    };

    // Register event listeners
    socket.on('chat-message-received', handleMessageReceived);
    socket.on('chat-messages-loaded', handleMessagesLoaded);
    socket.on('chat-user-typing', handleUserTyping);
    socket.on('chat-user-stopped-typing', handleUserStoppedTyping);
    socket.on('chat-message-deleted', handleMessageDeleted);
    socket.on('chat-link-preview-ready', handleLinkPreviewUpdate);
    socket.on('chat-error', handleChatError);

    // Cleanup
    return () => {
      socket.off('chat-message-received', handleMessageReceived);
      socket.off('chat-messages-loaded', handleMessagesLoaded);
      socket.off('chat-user-typing', handleUserTyping);
      socket.off('chat-user-stopped-typing', handleUserStoppedTyping);
      socket.off('chat-message-deleted', handleMessageDeleted);
      socket.off('chat-link-preview-ready', handleLinkPreviewUpdate);
      socket.off('chat-error', handleChatError);

      // Clear typing timeout
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }

      // Clear scroll timeout
      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current);
      }
    };
  }, [socket, currentUserId, isLoadingMore, sessionId, appendMessage, prependMessages, setSessionMessages, updateMessage, sessionMessages, messages.length, showToast]);

  // Handle scroll to load more messages
  const handleScroll = () => {
    if (!messagesContainerRef.current) return;

    const { scrollTop } = messagesContainerRef.current;

    // Show date badges on scroll
    setShowDateBadges(true);

    // Clear existing timeout
    if (scrollTimeoutRef.current) {
      clearTimeout(scrollTimeoutRef.current);
    }

    // Hide badges after 10 seconds of no scroll
    scrollTimeoutRef.current = setTimeout(() => {
      setShowDateBadges(false);
    }, 10000);

    // Load more when scrolled to top
    if (scrollTop === 0 && hasMoreMessages && !isLoadingMore) {
      loadMoreMessages();
    }
  };

  // Load messages from backend
  const loadMessages = (before?: Date) => {
    if (!socket) return;

    socket.emit('chat-load-messages', {
      sessionId,
      before,
      limit: MESSAGES_PER_PAGE,
    });
  };

  const loadMoreMessages = () => {
    if (!hasMoreMessages || isLoadingMore || messages.length === 0) return;

    setIsLoadingMore(true);
    const oldestMessage = messages[0];
    loadMessages(new Date(oldestMessage.timestamp));
  };

  const handleSendMessage = () => {
    if (!inputValue.trim() || !socket) return;

    // Stop typing indicator
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    socket.emit('chat-typing-stop', {
      sessionId,
      userId: currentUserId,
    });

    // Send message
    socket.emit('chat-message', {
      sessionId,
      userId: currentUserId,
      userName: currentUserName,
      message: inputValue.trim(),
      type: 'text',
      timestamp: Date.now(),
    });

    setInputValue('');
    inputRef.current?.focus();
  };

  // Handle typing indicator
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setInputValue(e.target.value);

    if (!socket) return;

    // Send typing start
    socket.emit('chat-typing-start', {
      sessionId,
      userId: currentUserId,
      userName: currentUserName,
    });

    // Clear existing timeout
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    // Set new timeout to stop typing indicator
    typingTimeoutRef.current = setTimeout(() => {
      socket.emit('chat-typing-stop', {
        sessionId,
        userId: currentUserId,
      });
    }, 2000);
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // A reference surface: you read and post chat *while* running the room, so
  // this is a non-modal Sheet — no dimming, no focus trap. (It used to dim the
  // whole room with bg-black/30 just to show a message list, and the
  // `if (!isOpen) return null` guard meant its exit animation never played.)
  return (
    <Sheet
      open={isOpen}
      onClose={onClose}
      side="right"
      width="w-full sm:w-[380px] sm:max-w-[380px]"
      edge="right-14"
      header={
        <div className="flex flex-shrink-0 items-center justify-between border-b border-white/[0.08] px-4 py-4">
          <h2 id="cue-sheet-title" className="flex items-center gap-2 font-display text-base font-medium tracking-tight text-cue-text">
            <MessageCircle className="h-4 w-4 text-cue-lime" />
            Chat
          </h2>
          <button
            onClick={onClose}
            aria-label="Close chat"
            className="rounded-cue p-1.5 text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      }
      // Chat owns its own scrolling: a scroll container plus a pinned composer.
      bodyClassName="flex min-h-0 flex-1 flex-col"
    >
        {/* Messages container with scroll */}
        <div
          ref={messagesContainerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto overflow-x-hidden py-0 px-2 touch-pan-y"
          style={{
            WebkitOverflowScrolling: 'touch',
            minHeight: 0
          }}
        >
          <div className="space-y-3 pb-4">
        {/* Loading indicator at top - only for pagination */}
        {isLoadingMore && messages.length > 0 && (
          <div className="flex justify-center py-3 mb-2">
            <div className="bg-black/40 backdrop-blur-sm px-4 py-2 rounded-full border border-white/[0.08]">
              <Loader2 className="w-5 h-5 text-cue-lime animate-spin" />
            </div>
          </div>
        )}

        {/* Empty state - only show after initial load completes */}
        {messages.length === 0 && !isInitialLoad && (
          <div className="flex flex-col items-center justify-center h-full text-center px-6">
            <div className="w-16 h-16 rounded-cue-lg bg-white/5 border border-white/[0.08] flex items-center justify-center mb-4">
              <MessageCircle className="w-8 h-8 text-cue-faint" />
            </div>
            <h4 className="text-cue-text text-sm font-medium mb-1">No messages yet</h4>
            <p className="text-cue-faint text-xs">Start the conversation!</p>
          </div>
        )}

        {/* Initial loading state */}
        {messages.length === 0 && isInitialLoad && (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="w-8 h-8 text-cue-lime animate-spin" />
          </div>
        )}

        {/* Message Groups by Day */}
        <AnimatePresence mode="popLayout">
          {Object.entries(dayGroups).map(([dayKey, dayMessages]) => {
            const messageGroups = groupMessages(dayMessages);
            const firstMessageTime = dayMessages[0]?.timestamp || Date.now();

            return (
            <div key={dayKey}>
              {/* Sticky Day Header - shows only on scroll */}
              {showDateBadges && (
                <div className="sticky top-0 z-10 flex items-center justify-center py-2 mb-4 transition-opacity duration-300">
                  <div className="text-xs text-cue-muted bg-black/60 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/[0.08]">
                    {getDateLabel(firstMessageTime)}
                  </div>
                </div>
              )}

              {/* User Message Groups */}
              {messageGroups.map((group) => (
            <motion.div
              key={`group-${group.userId}-${group.startTime}`}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.8 }}
              className="mb-4"
            >
              {/* User name for other users (not for current user) */}
              {group.userId !== currentUserId && (
                <div className="pl-10 mb-1">
                  <span className="text-xs font-semibold text-cue-muted">{group.userName}</span>
                </div>
              )}

              {/* Messages in group */}
              <div className={`flex flex-col gap-1 w-full ${group.userId === currentUserId ? 'items-end justify-end' : 'items-start justify-start'}`}>
                {group.messages.map((msg, msgIndex) => {
                  const isLastInGroup = msgIndex === group.messages.length - 1;
                  const isFirstInGroup = msgIndex === 0;
                  const isFromCurrentUser = msg.userId === currentUserId;

                  // Dynamic border radius based on position in group
                  let borderRadiusClass = 'rounded-2xl';
                  if (group.messages.length > 1) {
                    if (isFromCurrentUser) {
                      if (isFirstInGroup) borderRadiusClass = 'rounded-2xl rounded-tr-md';
                      else if (isLastInGroup) borderRadiusClass = 'rounded-2xl rounded-br-md';
                      else borderRadiusClass = 'rounded-2xl rounded-tr-md rounded-br-md';
                    } else {
                      if (isFirstInGroup) borderRadiusClass = 'rounded-2xl rounded-tl-md';
                      else if (isLastInGroup) borderRadiusClass = 'rounded-2xl rounded-bl-md';
                      else borderRadiusClass = 'rounded-2xl rounded-tl-md rounded-bl-md';
                    }
                  } else if (isFromCurrentUser) {
                    borderRadiusClass = 'rounded-2xl rounded-br-md';
                  } else {
                    borderRadiusClass = 'rounded-2xl rounded-bl-md';
                  }

                  // Detect URLs in message
                  const urls = detectUrls(msg.message);
                  const hasUrl = urls.length > 0;

                  return (
                    <div
                      key={msg.id}
                      className={`flex items-end gap-2 ${isFromCurrentUser ? 'flex-row-reverse justify-end' : 'flex-row justify-start'}`}
                    >
                      {/* Avatar - only on last message */}
                      <div className="w-8 h-8 flex-shrink-0">
                        {isLastInGroup && (
                          <div className="w-full h-full rounded-full bg-cue-lime flex items-center justify-center text-cue-bg text-xs font-semibold">
                            {msg.userName.charAt(0).toUpperCase()}
                          </div>
                        )}
                      </div>

                      {/* Message bubble */}
                      <div className={`flex items-end gap-2 group/message ${isFromCurrentUser ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`relative ${borderRadiusClass} ${
                            isFromCurrentUser
                              ? 'bg-cue-lime text-cue-bg px-2 pt-2 pb-2'
                              : 'bg-white/5 text-cue-text border border-white/[0.08] px-3 pt-2 pb-2'
                          }`}
                          style={{
                            maxWidth: isFromCurrentUser ? '70%' : '75%',
                            minWidth: '120px',
                            width: 'fit-content'
                          }}
                        >
                          {/* Link preview - show first if exists */}
                          {msg.linkPreview && (
                            <a
                              href={msg.linkPreview.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block mb-2 rounded-cue overflow-hidden bg-black/20 border border-white/[0.08] hover:bg-black/30 transition-all cursor-pointer group"
                            >
                              {msg.linkPreview.image && (
                                // eslint-disable-next-line @next/next/no-img-element -- arbitrary remote preview URL with onError fallback; next/image would change layout and need remote-domain config
                                <img
                                  src={msg.linkPreview.image}
                                  alt={msg.linkPreview.title || 'Link preview'}
                                  className="w-full h-40 object-contain bg-black/30 group-hover:scale-105 transition-transform"
                                  onError={(e) => {
                                    // Hide image if it fails to load
                                    (e.target as HTMLImageElement).style.display = 'none';
                                  }}
                                />
                              )}
                              <div className="p-2">
                                {msg.linkPreview.title && (
                                  <p className="text-xs font-semibold line-clamp-1 group-hover:underline">{msg.linkPreview.title}</p>
                                )}
                                {msg.linkPreview.description && (
                                  <p className="text-xs text-cue-muted line-clamp-2 mt-1">{msg.linkPreview.description}</p>
                                )}
                                {msg.linkPreview.siteName && (
                                  <p className="text-xs text-cue-faint mt-1 flex items-center gap-1">
                                    <LinkIcon className="w-3 h-3" />
                                    {msg.linkPreview.siteName}
                                  </p>
                                )}
                              </div>
                            </a>
                          )}

                          {/* Message content - links at bottom */}
                          <div className={isFromCurrentUser ? 'pr-11' : 'pr-2'}>
                            {hasUrl ? (
                              <div className="text-sm leading-relaxed whitespace-pre-wrap" style={{ wordBreak: 'break-word' }}>
                                {msg.message.split(/(https?:\/\/[^\s]+)/g).map((part, i) => {
                                  if (part.match(/^https?:\/\//)) {
                                    return (
                                      <a
                                        key={i}
                                        href={part}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="underline hover:opacity-80 break-all"
                                      >
                                        {part}
                                      </a>
                                    );
                                  }
                                  return <span key={i}>{part}</span>;
                                })}
                              </div>
                            ) : (
                              <span className="text-sm leading-relaxed whitespace-pre-wrap" style={{ wordBreak: 'break-word' }}>{msg.message}</span>
                            )}
                          </div>

                          {/* Timestamp at bottom right - absolutely positioned, no extra space */}
                          <span
                            className={`absolute text-[10px] opacity-60 select-none pointer-events-none ${
                              isFromCurrentUser ? 'bottom-1 right-2' : 'bottom-1 right-3'
                            }`}
                            style={{ lineHeight: '1' }}
                          >
                            {new Date(msg.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                              hour12: false
                            })}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          ))}
            </div>
            );
          })}
        </AnimatePresence>

        {/* Typing indicator */}
        {typingUsers.size > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-center gap-2 text-cue-muted text-sm"
          >
            <div className="flex gap-1">
              <span className="w-2 h-2 bg-cue-muted rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></span>
              <span className="w-2 h-2 bg-cue-muted rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></span>
              <span className="w-2 h-2 bg-cue-muted rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></span>
            </div>
            <span>
              {Array.from(typingUsers).slice(0, 2).join(', ')}
              {typingUsers.size > 2 && ` +${typingUsers.size - 2}`}
              {' '}typing...
            </span>
          </motion.div>
        )}

        <div ref={messagesEndRef} />
          </div>
        </div>

        {/* Input area */}
        <div
          className="flex-shrink-0 p-4 border-t border-white/[0.08] bg-cue-surface/95 backdrop-blur-xl"
          style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
        >
          <div className="bg-white/5 rounded-cue border border-white/[0.08] overflow-hidden hover:border-white/[0.08] transition-all">
            <div className="flex items-center gap-2 px-3 py-3">
              {/* Input field */}
              <input
                ref={inputRef}
                type="text"
                value={inputValue}
                onChange={handleInputChange}
                onKeyPress={handleKeyPress}
                placeholder="Type a message..."
                className="flex-1 bg-transparent text-cue-text text-base sm:text-sm outline-none placeholder:text-cue-faint"
                style={{ fontSize: 'max(16px, 1rem)' }}
              />

              {/* Send button */}
              <button
                onClick={handleSendMessage}
                disabled={!inputValue.trim()}
                className={`w-8 h-8 rounded-cue flex items-center justify-center transition-all ${
                  inputValue.trim()
                    ? 'bg-cue-lime hover:bg-cue-lime/90 text-cue-bg'
                    : 'bg-white/5 text-cue-faint cursor-not-allowed'
                }`}
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
    </Sheet>
  );
}
