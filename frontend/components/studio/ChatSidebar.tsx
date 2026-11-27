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
import { useChatResync } from '@/hooks/useChatResync';
import { useChatRefusal } from './useChatRefusal';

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
  /** False for a guest while the host has chat off for guests: they read but cannot write. */
  canSend?: boolean;
  /** One-tap messages under the box; guests get their own set (cues like "You're on next" are the crew's). */
  quick?: ReadonlyArray<string>;
  /** Host and producers: "@Sam ..." offers to go as a cue card (studio/cue/ChatCueOffer). */
  cueOffer?: (input: string, clear: () => void) => React.ReactNode;
}

const MESSAGES_PER_PAGE = 20;

/** One-tap messages people send while running a live show (backstage cues). */
const QUICK = ['Can you hear me?', 'Starting in 1 minute', "You're on next", 'Please mute', 'Be right back'];

export default function ChatSidebar({
  isOpen,
  onClose,
  sessionId,
  currentUserId,
  currentUserName,
  socket,
  canSend = true,
  quick = QUICK, cueOffer,
}: ChatSidebarProps) {
  const { sessionMessages, setSessionMessages, appendMessage, prependMessages, updateMessage, mergeMessages } = useChatContext();
  // The socket came back (hooks/useStudioSocketRejoin.ts): the next loaded page is the latest backlog, merged in.
  const resyncingRef = useChatResync(socket, sessionId, MESSAGES_PER_PAGE);
  const { showToast } = useToast();

  // Get messages for current session from context
  const messages = sessionMessages[sessionId] || [];

  const [inputValue, setInputValue] = useState('');
  const { refused, slow, noteSent } = useChatRefusal(socket, sessionId, setInputValue);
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
      if (resyncingRef.current) {
        resyncingRef.current = false;
        mergeMessages(sessionId, data.messages);
        return;
      }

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
  }, [socket, currentUserId, isLoadingMore, sessionId, appendMessage, prependMessages, setSessionMessages, updateMessage, mergeMessages, resyncingRef, sessionMessages, messages.length, showToast]);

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

  const handleSendMessage = (text?: string) => {
    const body = (text ?? inputValue).trim();
    if (!body || !socket) return;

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
    noteSent(body);
    socket.emit('chat-message', {
      sessionId,
      userId: currentUserId,
      userName: currentUserName,
      message: body,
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
      docked
      header={
        <div className="flex flex-shrink-0 items-center justify-between border-b-[1.5px] border-black px-4 py-3.5">
          <h2 id="cue-sheet-title" className="font-tape-display text-[18px] font-medium text-black">Chat</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat"
            className="grid h-8 w-8 place-items-center max-sm:h-11 max-sm:w-11 rounded-full text-black hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black"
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
          className="flex-1 overflow-y-auto overflow-x-hidden px-3 pt-3 touch-pan-y"
          style={{
            WebkitOverflowScrolling: 'touch',
            minHeight: 0
          }}
        >
          <div className="flex min-h-full flex-col space-y-3 pb-4">
        {/* Loading indicator at top - only for pagination */}
        {isLoadingMore && messages.length > 0 && (
          <div className="flex justify-center py-3 mb-2">
            <div className="rounded-full bg-[#F6F7F8] px-4 py-2" role="status" aria-label="Loading earlier messages">
              <Loader2 className="h-5 w-5 animate-spin text-black" />
            </div>
          </div>
        )}

        {/* Empty state - only show after initial load completes */}
        {messages.length === 0 && !isInitialLoad && (
          <div className="mt-auto px-2 pb-1">
            <MessageCircle className="mb-2 h-6 w-6 text-black/30" />
            <p className="text-[14px] font-medium text-black">Talk behind the scenes</p>
            <p className="mt-0.5 text-[13px] text-[#4A4E55]">Only people in the studio see this chat. Viewers and recordings never do.</p>
          </div>
        )}

        {/* Initial loading state */}
        {messages.length === 0 && isInitialLoad && (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="w-6 h-6 text-black/40 animate-spin" />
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
                  <div className="rounded-full border border-black/10 bg-white px-3 py-1 text-[12px] text-[#4A4E55]">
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
                <div className="pl-10 mb-1 min-w-0">
                  <span className="block truncate text-[12px] font-semibold text-[#4A4E55]">{group.userName}</span>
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
                          <div className="w-full h-full rounded-full border-[1.5px] border-black bg-white flex items-center justify-center text-black text-xs font-semibold">
                            {msg.userName.charAt(0).toUpperCase()}
                          </div>
                        )}
                      </div>

                      {/* Message bubble */}
                      <div className={`flex items-end gap-2 group/message ${isFromCurrentUser ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`relative ${borderRadiusClass} ${
                            isFromCurrentUser
                              ? 'bg-[#C7F000] text-black border-[1.5px] border-black px-3 pt-2 pb-2'
                              : 'bg-[#F6F7F8] text-black border-[1.5px] border-black/10 px-3 pt-2 pb-2'
                          }`}
                          style={{ maxWidth: '250px', width: 'max-content' }}
                        >
                          {/* Link preview - show first if exists */}
                          {msg.linkPreview && (
                            <a
                              href={msg.linkPreview.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group mb-2 block cursor-pointer overflow-hidden rounded-[12px] border border-black/10 bg-[#F6F7F8] transition-colors hover:border-black/30"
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
                                  <p className="mt-1 line-clamp-2 text-xs text-[#4A4E55]">{msg.linkPreview.description}</p>
                                )}
                                {msg.linkPreview.siteName && (
                                  <p className="mt-1 flex items-center gap-1 text-xs text-[#6B6F76]">
                                    <LinkIcon className="w-3 h-3" />
                                    {msg.linkPreview.siteName}
                                  </p>
                                )}
                              </div>
                            </a>
                          )}

                          {/* Message content - links at bottom */}
                          <div className="pr-9">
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
        )}

        <div ref={messagesEndRef} />
          </div>
        </div>

        {/* Input area */}
        <div
          className="flex-shrink-0 border-t-[1.5px] border-black bg-white p-3"
          // The docked Sheet already clears the home indicator on phones.
          style={{ paddingBottom: '1rem' }}
        >
          {!canSend && <p role="status" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2.5 text-center text-[14px] text-black">{refused ? 'Your last message was not sent: the host' : 'The host'} has turned off chat for guests. You can still read it.</p>}
          {canSend && cueOffer?.(inputValue, () => setInputValue(''))}
          {canSend && slow && <p role="status" className="mb-2 px-1 text-[13px] text-[#4A4E55]">{slow}</p>}
          {canSend && !slow && refused && <p role="status" className="mb-2 px-1 text-[13px] text-[#4A4E55]">Your last message was not sent. It is back in the box to try again.</p>}
          {canSend && !inputValue && quick.length > 0 && (
            <div className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 pb-1" aria-label="Quick messages">
              {quick.map((q) => (
                <button key={q} type="button" onClick={() => handleSendMessage(q)}
                  className="shrink-0 rounded-full border-[1.5px] border-black/20 bg-white px-3 py-1 text-[13px] text-black [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:px-4 transition-colors hover:border-black hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">
                  {q}
                </button>
              ))}
            </div>
          )}
          <div hidden={!canSend} className="overflow-hidden rounded-full border-[1.5px] border-black bg-white">
            <div className="flex items-center gap-2 py-1 pl-4 pr-1">
              {/* Input field */}
              <input
                ref={inputRef}
                type="text"
                value={inputValue}
                onChange={handleInputChange}
                onKeyPress={handleKeyPress}
                placeholder="Message the studio"
                maxLength={4000}
                aria-label="Message the studio"
                className="flex-1 bg-transparent text-black outline-none placeholder:text-[#4A4E55]"
                style={{ fontSize: '16px' }}
              />

              {/* Send button */}
              <button
                onClick={() => handleSendMessage()}
                disabled={!inputValue.trim()}
                aria-label="Send"
                className={`grid h-9 w-9 place-items-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-black ${
                  inputValue.trim() ? 'bg-black text-white' : 'bg-[#F6F7F8] text-black/30 cursor-not-allowed'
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
